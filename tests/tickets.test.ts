import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { getAddress, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { redeemTypedData, ticketDomain, transferTypedData } from "../app/ticket-authorization.ts";
import TicketsModule from "../ignition/modules/Tickets.ts";

const A1 = "0xa1a1a1a1a1a141a181a1a1a1a1a1a1a1";
const A2 = "0xa2a2a2a2a2a242a282a2a2a2a2a2a2a2";
const EMPTY_UUID = "0x00000000000000000000000000000000";
const ACTIVE = 0;
const REDEEMED = 1;
const ISSUE = 0;
const TRANSFER = 1;
const REDEEM = 2;

async function setup() {
  const { ignition, viem, provider } = await network.create("default");
  const { tickets } = await ignition.deploy(TicketsModule);
  const client = await viem.getPublicClient();
  const [issuer, relayer, otherRelayer] = await viem.getWalletClients();
  const alice = privateKeyToAccount(generatePrivateKey());
  const bob = privateKeyToAccount(generatePrivateKey());
  const charlie = privateKeyToAccount(generatePrivateKey());
  const domain = ticketDomain(await client.getChainId(), tickets.address);

  return { tickets, client, provider, issuer, relayer, otherRelayer, alice, bob, charlie, domain };
}

describe("Tickets", () => {
  it("T1–T2: wystawia unikalny bilet i odczytuje właściciela, status oraz nonce", async () => {
    const { tickets, issuer, alice, bob } = await setup();
    assert.equal(await tickets.read.issuer(), getAddress(issuer.account.address));
    await assert.rejects(tickets.read.getTicket([A1]), /TicketNotFound/);

    await tickets.write.issue([A1, alice.address]);
    assert.deepEqual(await tickets.read.getTicket([A1]), [alice.address, ACTIVE, 0n]);
    await assert.rejects(tickets.write.issue([A1, bob.address]), /TicketAlreadyExists/);
    assert.deepEqual(await tickets.read.getTicket([A1]), [alice.address, ACTIVE, 0n]);

    await tickets.write.issue([A2, bob.address]);
    assert.deepEqual(await tickets.read.getTicket([A2]), [bob.address, ACTIVE, 0n]);
  });

  it("odrzuca wystawienie przez obce konto, pusty UUID, pustego odbiorcę i operacje na nieznanym bilecie", async () => {
    const { tickets, relayer, alice } = await setup();
    await assert.rejects(tickets.write.issue([A1, alice.address], { account: relayer.account }), /UnauthorizedIssuer/);
    await assert.rejects(tickets.write.issue([EMPTY_UUID, alice.address]), /InvalidTicketId/);
    await assert.rejects(tickets.write.issue([A1, zeroAddress]), /InvalidRecipient/);
    await assert.rejects(tickets.write.transfer([A1, alice.address, 0n, "0x"]), /TicketNotFound/);
    await assert.rejects(tickets.write.redeem([A1, 0n, "0x"]), /TicketNotFound/);
    assert.deepEqual(await tickets.getEvents.TicketOperation({ ticketId: A1 }, { fromBlock: 0n }), []);
  });

  it("T3–T4: przekazuje bilet odbiorcy, a podpis innego użytkownika odrzuca", async () => {
    const { tickets, client, relayer, alice, bob, charlie, domain } = await setup();
    await tickets.write.issue([A1, alice.address]);
    const transfer = await alice.signTypedData(transferTypedData(domain, A1, bob.address, 0n));
    const hash = await tickets.write.transfer([A1, bob.address, 0n, transfer], { account: relayer.account });
    const receipt = await client.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
    assert.equal(receipt.from, relayer.account.address.toLowerCase());
    assert.deepEqual(await tickets.read.getTicket([A1]), [bob.address, ACTIVE, 1n]);

    const wrong = await charlie.signTypedData(transferTypedData(domain, A1, charlie.address, 1n));
    await assert.rejects(tickets.write.transfer([A1, charlie.address, 1n, wrong]), /InvalidAuthorization/);
    assert.deepEqual(await tickets.read.getTicket([A1]), [bob.address, ACTIVE, 1n]);
  });

  it("T5–T6: po wykorzystaniu zachowuje właściciela i blokuje wykorzystanie oraz transfer", async () => {
    const { tickets, alice, bob, domain } = await setup();
    await tickets.write.issue([A1, alice.address]);
    const wrong = await bob.signTypedData(redeemTypedData(domain, A1, 0n));
    await assert.rejects(tickets.write.redeem([A1, 0n, wrong]), /InvalidAuthorization/);
    assert.deepEqual(await tickets.read.getTicket([A1]), [alice.address, ACTIVE, 0n]);

    const redeem = await alice.signTypedData(redeemTypedData(domain, A1, 0n));
    await tickets.write.redeem([A1, 0n, redeem]);
    const redeemed = [alice.address, REDEEMED, 1n];
    assert.deepEqual(await tickets.read.getTicket([A1]), redeemed);

    const redeemAgain = await alice.signTypedData(redeemTypedData(domain, A1, 1n));
    await assert.rejects(tickets.write.redeem([A1, 1n, redeemAgain]), /TicketAlreadyRedeemed/);
    assert.deepEqual(await tickets.read.getTicket([A1]), redeemed);
    const transfer = await alice.signTypedData(transferTypedData(domain, A1, bob.address, 1n));
    await assert.rejects(tickets.write.transfer([A1, bob.address, 1n, transfer]), /TicketAlreadyRedeemed/);
    assert.deepEqual(await tickets.read.getTicket([A1]), redeemed);
  });

  it("T7–T8: akceptuje podpis właściciela raz, także gdy później odzyska on bilet", async () => {
    const { tickets, alice, bob, domain } = await setup();
    await tickets.write.issue([A2, alice.address]);
    const message = transferTypedData(domain, A2, bob.address, 0n);
    for (const wrong of ["0x", await bob.signTypedData(message)] as const) {
      await assert.rejects(tickets.write.transfer([A2, bob.address, 0n, wrong]), /InvalidAuthorization/);
      assert.deepEqual(await tickets.read.getTicket([A2]), [alice.address, ACTIVE, 0n]);
    }

    const input = [A2, bob.address, 0n, await alice.signTypedData(message)] as const;
    await tickets.write.transfer(input);
    await assert.rejects(tickets.write.transfer(input), /InvalidNonce/);
    assert.deepEqual(await tickets.read.getTicket([A2]), [bob.address, ACTIVE, 1n]);

    const returnTicket = await bob.signTypedData(transferTypedData(domain, A2, alice.address, 1n));
    await tickets.write.transfer([A2, alice.address, 1n, returnTicket]);
    await assert.rejects(tickets.write.transfer(input), /InvalidNonce/);
    assert.deepEqual(await tickets.read.getTicket([A2]), [alice.address, ACTIVE, 2n]);
  });

  it("wiąże podpis z odbiorcą, UUID, nonce, operacją, łańcuchem i adresem kontraktu", async () => {
    const { tickets, alice, bob, charlie, domain } = await setup();
    await tickets.write.issue([A1, alice.address]);
    await tickets.write.issue([A2, alice.address]);
    const signed = await alice.signTypedData(transferTypedData(domain, A1, bob.address, 0n));
    const wrongChain = await alice.signTypedData(transferTypedData({ ...domain, chainId: domain.chainId + 1 }, A1, bob.address, 0n));
    const wrongContract = await alice.signTypedData(transferTypedData({ ...domain, verifyingContract: charlie.address }, A1, bob.address, 0n));
    const wrongNonce = await alice.signTypedData(transferTypedData(domain, A1, bob.address, 1n));
    const redeem = await alice.signTypedData(redeemTypedData(domain, A1, 0n));

    for (const args of [
      [A1, charlie.address, 0n, signed], [A2, bob.address, 0n, signed], [A1, bob.address, 0n, wrongNonce],
      [A1, bob.address, 0n, wrongChain], [A1, bob.address, 0n, wrongContract], [A1, bob.address, 0n, redeem],
    ] as const) {
      await assert.rejects(tickets.write.transfer(args), /InvalidAuthorization/);
    }
    await assert.rejects(tickets.write.redeem([A1, 0n, signed]), /InvalidAuthorization/);
    for (const recipient of [zeroAddress, alice.address]) {
      const signature = await alice.signTypedData(transferTypedData(domain, A1, recipient, 0n));
      await assert.rejects(tickets.write.transfer([A1, recipient, 0n, signature]), /InvalidRecipient/);
    }
    assert.deepEqual(await tickets.read.getTicket([A1]), [alice.address, ACTIVE, 0n]);
    assert.deepEqual(await tickets.read.getTicket([A2]), [alice.address, ACTIVE, 0n]);
  });

  it("T9: zapisuje pełną historię w kolejności wykonania z unikalnym numerem operacji", async () => {
    const { tickets, issuer, alice, bob, charlie, domain } = await setup();
    const issueHash = await tickets.write.issue([A1, alice.address]);
    await tickets.write.issue([A2, bob.address]);
    const aliceToBob = await alice.signTypedData(transferTypedData(domain, A1, bob.address, 0n));
    const firstHash = await tickets.write.transfer([A1, bob.address, 0n, aliceToBob]);
    const bobToCharlie = await bob.signTypedData(transferTypedData(domain, A1, charlie.address, 1n));
    const secondHash = await tickets.write.transfer([A1, charlie.address, 1n, bobToCharlie]);
    const redeem = await charlie.signTypedData(redeemTypedData(domain, A1, 2n));
    const redeemHash = await tickets.write.redeem([A1, 2n, redeem]);

    const events = await tickets.getEvents.TicketOperation({ ticketId: A1 }, { fromBlock: 0n });
    assert.deepEqual(events.map(({ args }) => args), [
      { ticketId: A1, operation: ISSUE, from: getAddress(issuer.account.address), to: alice.address, nonce: 0n },
      { ticketId: A1, operation: TRANSFER, from: alice.address, to: bob.address, nonce: 1n },
      { ticketId: A1, operation: TRANSFER, from: bob.address, to: charlie.address, nonce: 2n },
      { ticketId: A1, operation: REDEEM, from: charlie.address, to: zeroAddress, nonce: 3n },
    ]);
    assert.deepEqual(events.map(({ transactionHash }) => transactionHash), [issueHash, firstHash, secondHash, redeemHash]);
    assert.deepEqual(await tickets.read.getTicket([A1]), [charlie.address, REDEEMED, 3n]);
    assert.deepEqual(await tickets.read.getTicket([A2]), [bob.address, ACTIVE, 0n]);
  });

  for (const first of ["Bob", "Charlie"] as const) {
    it(`T13 lokalnie: dwa podpisy z tym samym nonce, ${first} trafia do kolejki jako pierwszy`, async () => {
      const { tickets, provider, client, relayer, otherRelayer, alice, bob, charlie, domain } = await setup();
      await tickets.write.issue([A1, alice.address]);
      const winner = first === "Bob" ? bob.address : charlie.address;
      const loser = first === "Bob" ? charlie.address : bob.address;
      const firstInput = [A1, winner, 0n, await alice.signTypedData(transferTypedData(domain, A1, winner, 0n))] as const;
      const secondInput = [A1, loser, 0n, await alice.signTypedData(transferTypedData(domain, A1, loser, 0n))] as const;
      await tickets.simulate.transfer(firstInput);
      await tickets.simulate.transfer(secondInput);

      await provider.request({ method: "evm_setAutomine", params: [false] });
      const gas = { gas: 250_000n, gasPrice: 2_000_000_000n };
      try {
        const firstHash = await tickets.write.transfer(firstInput, { ...gas, account: relayer.account });
        const secondHash = await tickets.write.transfer(secondInput, { ...gas, account: otherRelayer.account });
        await provider.request({ method: "evm_mine" });

        const won = await client.getTransactionReceipt({ hash: firstHash });
        const lost = await client.getTransactionReceipt({ hash: secondHash });
        assert.equal(won.status, "success");
        assert.equal(lost.status, "reverted");
        assert.equal(won.blockHash, lost.blockHash);
        assert.deepEqual(lost.logs, []);
        assert.deepEqual(await tickets.read.getTicket([A1]), [winner, ACTIVE, 1n]);

        const events = await tickets.getEvents.TicketOperation({ ticketId: A1 }, { fromBlock: won.blockNumber });
        assert.deepEqual(events.map(({ args }) => args.to), [winner]);
      } finally {
        await provider.request({ method: "evm_setAutomine", params: [true] });
      }
    });
  }
});
