import apiClient from "./apiClient";

const homeApi = {
  liveData: async (signal) => {
    const { data } = await apiClient.trade.get("/api/market/livedata", { signal });
    return data;
  },

  summaryAll: async (signal) => {
    const { data } = await apiClient.trade.get("/api/market/summary/allcoins", { signal });
    return data;
  },
};

export default homeApi;
