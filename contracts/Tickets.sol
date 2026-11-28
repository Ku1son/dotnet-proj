// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

contract Tickets is EIP712 {
    enum Status { ACTIVE, REDEEMED }
    enum Operation { ISSUE, TRANSFER, REDEEM }

    struct Ticket {
        address owner;
        Status status;
        uint256 nonce;
    }

    bytes32 private constant TRANSFER_TYPEHASH =
        keccak256("Transfer(bytes16 ticketId,address recipient,uint256 nonce)");
    bytes32 private constant REDEEM_TYPEHASH = keccak256("Redeem(bytes16 ticketId,uint256 nonce)");

    address public immutable issuer;
    mapping(bytes16 ticketId => Ticket) private tickets;

    error UnauthorizedIssuer();
    error InvalidTicketId();
    error TicketAlreadyExists(bytes16 ticketId);
    error TicketNotFound(bytes16 ticketId);
    error TicketAlreadyRedeemed(bytes16 ticketId);
    error InvalidRecipient();
    error InvalidNonce(uint256 expected, uint256 provided);
    error InvalidAuthorization();

    event TicketOperation(
        bytes16 indexed ticketId, Operation operation, address from, address to, uint256 nonce
    );

    constructor() EIP712("Tickets", "1") {
        issuer = msg.sender;
    }

    function issue(bytes16 ticketId, address recipient) external {
        if (msg.sender != issuer) revert UnauthorizedIssuer();
        if (ticketId == bytes16(0)) revert InvalidTicketId();
        if (recipient == address(0)) revert InvalidRecipient();
        if (tickets[ticketId].owner != address(0)) revert TicketAlreadyExists(ticketId);

        tickets[ticketId] = Ticket({owner: recipient, status: Status.ACTIVE, nonce: 0});
        emit TicketOperation(ticketId, Operation.ISSUE, msg.sender, recipient, 0);
    }

    function getTicket(bytes16 ticketId) external view returns (address owner, Status status, uint256 nonce) {
        Ticket storage ticket = _existingTicket(ticketId);
        return (ticket.owner, ticket.status, ticket.nonce);
    }

    function transfer(bytes16 ticketId, address recipient, uint256 nonce, bytes calldata signature) external {
        Ticket storage ticket = _activeTicket(ticketId);
        address previousOwner = ticket.owner;

        bytes32 structHash = keccak256(abi.encode(TRANSFER_TYPEHASH, ticketId, recipient, nonce));
        _authorize(ticket, nonce, structHash, signature);
        if (recipient == address(0) || recipient == previousOwner) revert InvalidRecipient();

        ticket.owner = recipient;
        ticket.nonce = nonce + 1;
        emit TicketOperation(ticketId, Operation.TRANSFER, previousOwner, recipient, ticket.nonce);
    }

    function redeem(bytes16 ticketId, uint256 nonce, bytes calldata signature) external {
        Ticket storage ticket = _activeTicket(ticketId);
        bytes32 structHash = keccak256(abi.encode(REDEEM_TYPEHASH, ticketId, nonce));
        _authorize(ticket, nonce, structHash, signature);

        ticket.status = Status.REDEEMED;
        ticket.nonce = nonce + 1;
        emit TicketOperation(ticketId, Operation.REDEEM, ticket.owner, address(0), ticket.nonce);
    }

    function _existingTicket(bytes16 ticketId) private view returns (Ticket storage ticket) {
        ticket = tickets[ticketId];
        if (ticket.owner == address(0)) revert TicketNotFound(ticketId);
    }

    function _activeTicket(bytes16 ticketId) private view returns (Ticket storage ticket) {
        ticket = _existingTicket(ticketId);
        if (ticket.status == Status.REDEEMED) revert TicketAlreadyRedeemed(ticketId);
    }

    function _authorize(Ticket storage ticket, uint256 nonce, bytes32 structHash, bytes calldata signature)
        private view
    {
        if (nonce != ticket.nonce) revert InvalidNonce(ticket.nonce, nonce);
        (address recovered, ECDSA.RecoverError recoverError, ) =
            ECDSA.tryRecover(_hashTypedDataV4(structHash), signature);
        if (recoverError != ECDSA.RecoverError.NoError || recovered != ticket.owner) {
            revert InvalidAuthorization();
        }
    }
}
