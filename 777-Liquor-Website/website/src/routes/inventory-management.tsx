import { createFileRoute } from "@tanstack/react-router";
import { InventoryManagementView } from "../components/InventoryManagementView";
import "../home-refresh.css";

export const Route = createFileRoute("/inventory-management")({
  head: () => ({
    meta: [
      { title: "Inventory Management — 777 Liquor" },
      {
        name: "description",
        content:
          "777 Liquor Inventory Management portal placeholder at inventory.777liquor.com for managing Cooler Door spreadsheets, UPC sizing, and live pricing.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: [{ rel: "canonical", href: "https://inventory.777liquor.com/" }],
  }),
  component: InventoryManagementView,
});
