import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ApprovalCard } from "@/components/ApprovalCard";
import { DesktopCapabilitiesProvider } from "@/components/DesktopCapabilities";
import { loadLocale } from "@/lib/i18n";
import { applySkin, prefersDarkScheme, type SkinId } from "@/lib/skins";
import { StoreProvider, type Message } from "@/state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
await loadLocale(params.get("lang") ?? "en");
applySkin((params.get("skin") ?? (prefersDarkScheme() ? "graphite" : "daylight")) as SkinId);

const bot = { id: "ledger", name: "Ledger Agent" };
const threadId = "example";
const message: Message = {
  id: "invoice-approval",
  role: "bot",
  kind: "options",
  at: Date.now(),
  card: {
    title: "Approval needed",
    subtitle: "Pay three example invoices for the library.",
    requestId: "example-approval",
    options: ["Allow", "Deny"],
    tool: "mcp__library_ledger__create_payments",
    toolInput: JSON.stringify({ amount: "$1,240.00", from: "Operating ••2082", payees: ["North Paper", "Harbor Print", "Maple Office"] }),
    expiresAt: Date.now() + 536_000,
    ownerRule: { tool: "mcp__library_ledger__create_payments", scope: { account: "operating" }, description: "Pay these library invoices" },
  },
};

function ApprovalExample() {
  const [row, setRow] = useState(message);
  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      if (String(input) === "/api/threads/example/respond" && typeof init?.body === "string") {
        const decision = JSON.parse(init.body);
        setRow({
          ...message,
          card: { ...message.card!, answered: decision.behavior,
            ...(decision.rule === "allow" ? { ruleSaved: { id: "example-rule", behavior: "allow", description: "Pay these library invoices" } } : {}),
          },
        });
      }
      return new Response("{}", { headers: { "content-type": "application/json" } });
    };
    return () => { window.fetch = original; };
  }, []);
  return <main className="min-h-screen bg-app p-5 text-ink">
    <div className="mx-auto flex max-w-md flex-col p-px" data-rich-approval-example="">
      <ApprovalCard bot={bot} threadId={threadId} message={row} inline={{ bot }} />
    </div>
  </main>;
}

createRoot(document.getElementById("root")!).render(
  <DesktopCapabilitiesProvider><StoreProvider><ApprovalExample /></StoreProvider></DesktopCapabilitiesProvider>,
);
