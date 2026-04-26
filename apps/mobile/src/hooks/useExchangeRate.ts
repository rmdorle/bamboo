import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { DEFAULT_USD_TO_LRD } from "../utils/currency";

export function useExchangeRate(): number {
  const { data } = useQuery({
    queryKey: ["exchange-rate"],
    queryFn: async () => {
      const res = await api.get<{ data: { usdToLrd: number } }>("/exchange-rate");
      return res.data.data.usdToLrd;
    },
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
  return data ?? DEFAULT_USD_TO_LRD;
}
