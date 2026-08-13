import { index, layout, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  route("auth", "routes/auth.tsx"),
  layout("routes/app-layout.tsx", [
    index("routes/home.tsx"),
    route("categories", "routes/categories.tsx"),
    route("planning", "routes/planning.tsx"),
    route("report", "routes/report.tsx"),
  ]),
  route("health", "routes/health.ts"),
  route("api/:resource/:id?", "routes/api.ts"),
] satisfies RouteConfig;
