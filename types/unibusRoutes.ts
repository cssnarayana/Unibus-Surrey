export type UniBusRouteStatus = "active-mvp" | "planned" | "future";

export type UniBusRoute = {
  route: string;
  nightRoute?: string;
  operator: string;
  area: string;
  status: UniBusRouteStatus;
  priority: number;
  notes: string;
};

export type UniBusRoutesIndex = {
  product: string;
  phase: string;
  currentStableMvp: string;
  strategy: string;
  routes: UniBusRoute[];
};
