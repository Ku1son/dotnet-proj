import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import SepoliaProbeModule from "../ignition/modules/SepoliaProbe.ts";
import { probeTypedData } from "../scripts/probe-data.ts";

describe("SepoliaProbe", async () => {
  const { ignition, viem } = await network.create();
  const { probe } = await ignition.deploy(SepoliaProbeModule);
  const client = await viem.getPublicClient();
  const chainId = await client.getChainId();
  const signer = privateKeyToAccount(generatePrivateKey());
  const typedData = probeTypedData(chainId, probe.address, signer.address);

  it("odrzuca brak podpisu, podpis innego konta i podpis dla innej sieci", async () => {
    const otherSigner = privateKeyToAccount(generatePrivateKey());
    const [wrongSigner, wrongChain] = await Promise.all([
      otherSigner.signTypedData(typedData),
      signer.signTypedData(probeTypedData(chainId + 1, probe.address, signer.address)),
    ]);

    for (const signature of ["0x", wrongSigner, wrongChain] as const) {
      await assert.rejects(probe.write.confirm([signer.address, signature]), /InvalidAuthorization/);
      assert.equal(await probe.read.confirmed([signer.address]), false);
    }
  });

  it("przyjmuje poprawny podpis przez osobne konto i odrzuca jego powtórzenie", async () => {
    const signature = await signer.signTypedData(typedData);
    const [relayer] = await viem.getWalletClients();
    assert.notEqual(relayer.account.address.toLowerCase(), signer.address.toLowerCase());

    const hash = await probe.write.confirm([signer.address, signature], { account: relayer.account });
    const receipt = await client.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
    assert.equal(receipt.from.toLowerCase(), relayer.account.address.toLowerCase());
    const events = await probe.getEvents.Confirmed({}, { fromBlock: receipt.blockNumber, toBlock: receipt.blockNumber });
    assert.deepEqual(events.map((event) => event.args.signer), [signer.address]);
    assert.equal(await probe.read.confirmed([signer.address]), true);

    await assert.rejects(probe.write.confirm([signer.address, signature]), /AlreadyConfirmed/);
    assert.equal(await probe.read.confirmed([signer.address]), true);
  });
});
