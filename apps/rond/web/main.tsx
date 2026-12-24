import "@rond/ui/styles.css";
import { mountPlatformApp } from "@rond/ui";
import { House } from "lucide-react";
import en from "./i18n/en.json";
import nl from "./i18n/nl.json";
import { HomePage } from "./pages/Home";

mountPlatformApp({
  appName: "Rond",
  nav: [{ label: "app.everyone", items: [{ to: "/", label: "app.home", icon: House, end: true }] }],
  routes: [{ path: "/", element: <HomePage /> }],
  translations: { en, nl },
});
