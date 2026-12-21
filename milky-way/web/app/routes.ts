import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("solar-system", "routes/solar-system.tsx"),
] satisfies RouteConfig;
