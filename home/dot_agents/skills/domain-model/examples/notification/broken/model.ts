export type User = { id: string; name: string };
export type Group = { id: string; name: string };

type NotificationBase = {
  id: string;
  body: string;
  createdAt: Date;
  readAt: Date | null;
};

export type Notification =
  | (NotificationBase & { kind: "broadcast"; from: "system"; to: "all" })
  | (NotificationBase & { kind: "social"; from: "user" | "admin"; to: "one"; actor: User; recipient: User[] })
  | (NotificationBase & { kind: "reminder"; from: "system"; to: "one"; recipient: User })
  | (NotificationBase & { kind: "announce"; from: "admin"; to: "everyone"; groups: Group[] });
