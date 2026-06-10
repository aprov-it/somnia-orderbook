/* Real injected-wallet bridge (EIP-1193 / window.ethereum). No libraries — this is
   what ChainClient/wagmi would wrap in production. Used only in LIVE mode. */
(function () {
  "use strict";

  // Somnia networks (mirror lib/somnia.ts)
  var CHAINS = {
    mainnet: {
      key: "mainnet", id: 5031, hex: "0x13a7", name: "Somnia", symbol: "SOMI",
      rpc: "https://api.infra.mainnet.somnia.network/", explorer: "https://explorer.somnia.network",
    },
    testnet: {
      key: "testnet", id: 50312, hex: "0xc488", name: "Somnia Shannon Testnet", symbol: "STT",
      rpc: "https://api.infra.testnet.somnia.network/", explorer: "https://shannon-explorer.somnia.network",
    },
  };

  function eth() { return window.ethereum; }
  var listeners = new Set();
  var state = { account: null, chainId: null };
  var bound = false;

  function emit() { var s = Object.assign({}, state); listeners.forEach(function (cb) { cb(s); }); }

  function bind() {
    if (bound || !eth() || !eth().on) return;
    bound = true;
    eth().on("accountsChanged", function (a) { state.account = (a && a[0]) || null; emit(); });
    eth().on("chainChanged", function (c) { state.chainId = c; emit(); });
  }

  async function connect() {
    if (!eth()) throw new Error("No browser wallet detected. Install MetaMask or another EIP-1193 wallet.");
    var accs = await eth().request({ method: "eth_requestAccounts" });
    if (!accs || !accs.length) throw new Error("No account authorised.");
    state.account = accs[0];
    try { state.chainId = await eth().request({ method: "eth_chainId" }); } catch (e) {}
    bind();
    emit();
    return state.account;
  }

  async function switchChain(chain) {
    if (!eth()) throw new Error("No browser wallet.");
    try {
      await eth().request({ method: "wallet_switchEthereumChain", params: [{ chainId: chain.hex }] });
    } catch (e) {
      // 4902 = chain not added yet
      if (e && (e.code === 4902 || /Unrecognized|not been added/i.test(e.message || ""))) {
        await eth().request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: chain.hex, chainName: chain.name,
            nativeCurrency: { name: chain.symbol, symbol: chain.symbol, decimals: 18 },
            rpcUrls: [chain.rpc], blockExplorerUrls: [chain.explorer],
          }],
        });
      } else { throw e; }
    }
    try { state.chainId = await eth().request({ method: "eth_chainId" }); } catch (e) {}
    emit();
  }

  async function getBalance(addr) {
    if (!eth() || !addr) return null;
    var hex = await eth().request({ method: "eth_getBalance", params: [addr, "latest"] });
    return BigInt(hex); // wei (1e18)
  }

  function disconnect() { state.account = null; emit(); }
  function chainIdNum() {
    if (!state.chainId) return null;
    return typeof state.chainId === "string" ? parseInt(state.chainId, 16) : state.chainId;
  }

  window.RealWallet = {
    CHAINS: CHAINS,
    get state() { return state; },
    isAvailable: function () { return !!window.ethereum; },
    connect: connect, switchChain: switchChain, getBalance: getBalance,
    disconnect: disconnect, chainIdNum: chainIdNum,
    onChange: function (cb) { listeners.add(cb); return function () { listeners.delete(cb); }; },
  };
})();
