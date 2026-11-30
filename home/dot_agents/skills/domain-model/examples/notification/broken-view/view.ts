import type { Notification } from "./model.ts";

type InboxItem = Extract<Notification, { kind: "feedback" | "social" | "broadcast" }>;
type BannerItem = Extract<Notification, { kind: "broadcast" }>;

export const Inbox = (props: { items: InboxItem[] }): string => props.items.map((n) => n.body).join("\n");

export const Banner = (props: { notification: BannerItem }): string => props.notification.body;
