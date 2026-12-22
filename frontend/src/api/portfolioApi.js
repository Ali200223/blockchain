
import apiClient from "./apiClient";

export const portfolioApi = {
  // 1. Portfolio holdings from Server_3
  get: async () => {
    const { data } = await apiClient.trade.get(
      "/api/portfolio"
    );


    return data;
  },

  // 2. Wallet balance from the main backend
  getWallet: async () => {
    const { data } = await apiClient.core.get(
      "/api/wallet/me"
    );


    const wallet = data?.wallet ?? data;

    if (
      wallet?.balance == null ||
      !/^\d+(\.\d{1,2})?$/.test(String(wallet.balance))
    ) {
      throw new Error("Wallet balance missing");
    }

    return {
      ...wallet,
      balance: String(wallet.balance),
    };
  },

  // 3. Portfolio risk summary - Server 4000
  getRiskSummary: async () => {
    const { data } = await apiClient.trade.get(
      "/api/portfolio/risk/summary"
    );

    return data;
  },

  // 4. Stress test scenarios
  getRiskScenarios: async (shockDecimal = null) => {
    const { data } = await apiClient.trade.get(
      "/api/portfolio/risk/scenarios",
      {
        params:
          shockDecimal != null
            ? { shock: shockDecimal }
            : {},
      }
    );

    return data;
  },

  // 5. Correlation matrix
  getCorrelation: async () => {
    const { data } = await apiClient.trade.get(
      "/api/portfolio/risk/correlation"
    );

    return data;
  },

  // 6. Shock propagation / Contagion
  getPropagation: async (sourceAsset, shockDecimal) => {
    const { data } = await apiClient.trade.get(
      "/api/portfolio/risk/propagation",
      {
        params: {
          sourceAsset,
          shock: shockDecimal,
        },
      }
    );

    return data;
  },

  // 7. News-driven risk
  getNewsRisk: async () => {
    const { data } = await apiClient.trade.get(
      "/api/portfolio/risk/news"
    );

    return data;
  },
};
