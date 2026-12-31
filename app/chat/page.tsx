import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import ChatFromUrl from "@/components/chat/Conversation";

export const metadata: Metadata = { title: "שיחה - FoodShare" };

// Android: the on-screen keyboard shrinks the page, so the composer stays visible
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

export default function ChatPage() {
  return (
    <Suspense fallback={<p className="page">טוען...</p>}>
      <ChatFromUrl />
    </Suspense>
  );
}
