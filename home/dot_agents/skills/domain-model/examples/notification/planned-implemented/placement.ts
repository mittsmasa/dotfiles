import type { Notification } from "./model.ts";

type Placement = "inbox" | "banner" | "push";

const assertNever = (value: never): never => {
  throw new Error(`unknown kind: ${JSON.stringify(value)}`);
};

export const placementsOf = (n: Notification): Placement[] => {
  switch (n.kind) {
    case "feedback":
      return ["inbox"];
    case "broadcast":
      return ["banner"];
    case "social":
      return ["inbox", "push"];
    case "announce":
      return ["banner", "inbox"];
    default:
      return assertNever(n);
  }
};

export const title = (n: Notification): string => {
  switch (n.kind) {
    case "feedback":
    case "broadcast":
      return "お知らせ";
    case "social":
      return `${n.actor.name}さんから`;
    case "announce":
      return "運営からのお知らせ";
  }
};
