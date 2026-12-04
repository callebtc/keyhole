import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { NETWORKS } from '../src/lib/networks';
import { detectSecret } from '../src/lib/secrets';
import { parseXpub } from '../src/lib/xpub';
import { readTrezorAccounts, trezorPath } from '../src/lib/trezor';

const connect = vi.hoisted(() => ({ init: vi.fn(async () => {}), getPublicKey: vi.fn() }));
vi.mock('@trezor/connect-web', () => ({ default: connect }));

const seed = mnemonicToSeedSync('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
const accountKey = (path: string, test = false) =>
  HDKey.fromMasterSeed(seed, test ? { private: 0x04358394, public: 0x043587cf } : undefined).derive(path).publicExtendedKey;

/** What getPublicKey returned for the public test seed: Trezor firmware 2.13.1 (emulator) through Suite. */
const RECORDED = [
  ["wpkh([73c5da0a/84h/0h/0h]xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V/<0;1>/*)#qf45pmyh", "m/84'/0'/0'", 'p2wpkh'],
  ["tr([73c5da0a/86h/0h/0h]xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ/<0;1>/*)#xf07c0qd", "m/86'/0'/0'", 'p2tr'],
  ["sh(wpkh([73c5da0a/49h/0h/0h]xpub6C6nQwHaWbSrzs5tZ1q7m5R9cPK9eYpNMFesiXsYrgc1P8bvLLAet9JfHjYXKjToD8cBRswJXXbbFpXgwsswVPAZzKMa1jUp2kVkGVUaJa7/<0;1>/*))#zmygnj3e", "m/49'/0'/0'", 'p2sh-p2wpkh'],
  ["pkh([73c5da0a/44h/0h/1h]xpub6BosfCnifzxcJJ1wYuntGJfF2zPJkDeG9ELNHcKNjezuea4tumswN9sH1psMdSVqCMoJC21Bv8usSeqSP4Sp1tLzW7aY59fGn9GCYzx5UTo/<0;1>/*)#y993t4wx", "m/44'/0'/1'", 'p2pkh'],
  ["wpkh([73c5da0a/84h/1h/0h]tpubDC8msFGeGuwnKG9Upg7DM2b4DaRqg3CUZa5g8v2SRQ6K4NSkxUgd7HsL2XVWbVm39yBA4LAxysQAm397zwQSQoQgewGiYZqrA9DsP4zbQ1M/<0;1>/*)#lxek0ef2", "m/84'/1'/0'", 'p2wpkh'],
] as const;

describe('Trezor account keys', () => {
  it('uses Suite’s account numbering for paths', () => {
    expect(trezorPath(NETWORKS.mainnet, 'p2wpkh', 1)).toBe("m/84'/0'/0'");
    expect(trezorPath(NETWORKS.mainnet, 'p2pkh', 3)).toBe("m/44'/0'/2'");
    expect(trezorPath(NETWORKS.testnet4, 'p2tr', 1)).toBe("m/86'/1'/0'");
  });

  it('parses the descriptors Trezor returns, with script type and origin', () => {
    for (const [descriptor, path, hint] of RECORDED) {
      expect(detectSecret(descriptor)).toBeNull();
      const x = parseXpub(descriptor);
      expect(x.hint).toBe(hint);
      expect(x.originPath).toBe(path);
      expect(x.key).toBe(accountKey(path, x.family === 'test'));
    }
  });
});

describe('readTrezorAccounts', () => {
  beforeEach(() => {
    connect.getPublicKey.mockReset();
  });
  /** Answers a bundle with one key per requested path. */
  const answer = (key: (path: string) => object) =>
    connect.getPublicKey.mockImplementation(async ({ bundle }: { bundle: { path: string }[] }) => ({
      success: true,
      payload: bundle.map(({ path }) => key(path)),
    }));

  it('reads every account type of the first three accounts in one request', async () => {
    answer((path) => ({ descriptor: `descriptor ${path}`, displayablePublicKey: `key ${path}` }));
    const accounts = await readTrezorAccounts(NETWORKS.mainnet);
    expect(connect.getPublicKey).toHaveBeenCalledTimes(1);
    const { bundle } = connect.getPublicKey.mock.lastCall![0];
    expect(bundle).toHaveLength(12);
    expect(bundle.slice(0, 4)).toEqual([
      { path: "m/84'/0'/0'", coin: 'btc', scriptType: 'SPENDWITNESS' },
      { path: "m/86'/0'/0'", coin: 'btc', scriptType: 'SPENDTAPROOT' },
      { path: "m/49'/0'/0'", coin: 'btc', scriptType: 'SPENDP2SHWITNESS' },
      { path: "m/44'/0'/0'", coin: 'btc', scriptType: 'SPENDADDRESS' },
    ]);
    expect(bundle[11].path).toBe("m/44'/0'/2'");
    expect(accounts).toHaveLength(12);
    expect(accounts![5]).toEqual({ type: 'p2tr', account: 2, path: "m/86'/0'/1'", key: "descriptor m/86'/0'/1'" });
    // the next batch reuses the initialised Connect
    await readTrezorAccounts(NETWORKS.mainnet, 4);
    expect(connect.getPublicKey.mock.lastCall![0].bundle[0].path).toBe("m/84'/0'/3'");
    expect(connect.init).toHaveBeenCalledTimes(1);
    expect(connect.init).toHaveBeenCalledWith({ manifest: expect.objectContaining({ appName: 'Keyhole' }) });
  });

  it('continues with later accounts, and on test networks', async () => {
    answer((path) => ({ displayablePublicKey: `vpub ${path}` }));
    const accounts = await readTrezorAccounts(NETWORKS.testnet4, 4, 1);
    expect(connect.getPublicKey.mock.lastCall![0].bundle).toEqual([
      { path: "m/84'/1'/3'", coin: 'test', scriptType: 'SPENDWITNESS' },
      { path: "m/86'/1'/3'", coin: 'test', scriptType: 'SPENDTAPROOT' },
      { path: "m/49'/1'/3'", coin: 'test', scriptType: 'SPENDP2SHWITNESS' },
      { path: "m/44'/1'/3'", coin: 'test', scriptType: 'SPENDADDRESS' },
    ]);
    // devices without descriptors give the SLIP-132 key
    expect(accounts!.map((a) => [a.account, a.key])).toEqual([
      [4, "vpub m/84'/1'/3'"],
      [4, "vpub m/86'/1'/3'"],
      [4, "vpub m/49'/1'/3'"],
      [4, "vpub m/44'/1'/3'"],
    ]);
  });

  it('returns nothing when cancelled and explains failures', async () => {
    const fail = (code: string, message: string) => connect.getPublicKey.mockResolvedValueOnce({ success: false, error: { code, message } });
    fail('Method_Interrupted', 'Popup closed');
    expect(await readTrezorAccounts(NETWORKS.mainnet)).toBeNull();
    fail('Method_Cancel', 'Canceled');
    expect(await readTrezorAccounts(NETWORKS.mainnet)).toBeNull();
    fail('Handshake_Error', 'popup-blocked');
    await expect(readTrezorAccounts(NETWORKS.mainnet)).rejects.toThrow(/blocked the Trezor Suite window/);
    fail('Failure_UnknownCode', 'handshake failed');
    await expect(readTrezorAccounts(NETWORKS.mainnet)).rejects.toThrow(/Trezor Suite did not connect/);
    fail('Method_PermissionsNotGranted', 'Permissions not granted');
    await expect(readTrezorAccounts(NETWORKS.mainnet)).rejects.toThrow('Permissions not granted');
  });
});
