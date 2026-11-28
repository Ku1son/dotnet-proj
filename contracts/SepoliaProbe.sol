// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

contract SepoliaProbe is EIP712 {
    bytes32 private constant CHECK_TYPEHASH = keccak256("Stage1Check(address signer)");

    mapping(address signer => bool) public confirmed;

    error InvalidAuthorization();
    error AlreadyConfirmed();

    event Confirmed(address indexed signer);

    constructor() EIP712("SepoliaProbe", "1") {}

    function confirm(address signer, bytes calldata signature) external {
        if (confirmed[signer]) revert AlreadyConfirmed();

        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(CHECK_TYPEHASH, signer)));
        (address recovered, ECDSA.RecoverError recoverError, ) = ECDSA.tryRecover(digest, signature);
        if (recoverError != ECDSA.RecoverError.NoError || recovered != signer) {
            revert InvalidAuthorization();
        }

        confirmed[signer] = true;
        emit Confirmed(signer);
    }
}
