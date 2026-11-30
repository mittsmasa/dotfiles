import type { Notification } from "./model.ts";

type InboxItem = Extract<Notification, { kind: "feedback" | "social" | "announce" }>;
type BannerItem = Extract<Notification, { kind: "broadcast" | "announce" }>;

export const Inbox = (props: { items: InboxItem[] }): string => props.items.map((n) => n.body).join("\n");

export const Banner = (props: { notification: BannerItem }): string => props.notification.body;
