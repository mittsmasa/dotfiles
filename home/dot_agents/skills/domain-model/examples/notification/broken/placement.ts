import type { Notification } from "./model.ts";

type Placement = "inbox" | "banner" | "push";

export const placementsOf = (n: Notification): Placement[] => {
  switch (n.kind) {
    case "social":
      return ["inbox", "push"];
    case "reminder":
      return ["inbox"];
    default:
      return ["banner"];
  }
};
