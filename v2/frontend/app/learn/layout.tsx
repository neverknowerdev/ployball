import type { Metadata } from "next";

export const metadata: Metadata = { title: "Learn to play" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
