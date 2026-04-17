import { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../features/auth/useAuth";

type NavItem = {
  to: string;
  label: string;
  icon: ReactNode;
  match?: (path: string) => boolean;
};

const icon = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const NAV: NavItem[] = [
  {
    to: "/dashboard",
    label: "Overview",
    icon: icon("M3 12l9-9 9 9M5 10v10h14V10"),
    match: (p) => p === "/" || p.startsWith("/dashboard"),
  },
  {
    to: "/marketplace",
    label: "Marketplace",
    icon: icon("M3 7l1-3h16l1 3M4 7v13a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7M3 7h18M9 12h6"),
    match: (p) => p.startsWith("/marketplace"),
  },
  {
    to: "/payments",
    label: "Payments",
    icon: icon("M3 10h18M6 15h4M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"),
  },
  {
    to: "/trust",
    label: "Circle Score",
    icon: icon("M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1 3-6z"),
    match: (p) => p.startsWith("/trust") || p.startsWith("/reliability"),
  },
];

function BambooWordmark() {
  return (
    <span
      style={{
        fontFamily: "'Cuckoo', 'Cuckoo Regular', cursive",
        fontSize: 28,
        fontWeight: 400,
        color: "var(--green)",
        letterSpacing: "-0.01em",
        lineHeight: 1,
      }}
    >
      Bamboo
    </span>
  );
}

function initials(name?: string | null, phone?: string | null) {
  if (name) {
    const parts = name.trim().split(/\s+/).slice(0, 2);
    return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "·";
  }
  if (phone) return phone.slice(-2);
  return "··";
}

export function AppLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const path = location.pathname;

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "row",
        background: "var(--bg-base)",
        color: "var(--text-primary)",
      }}
    >
      <aside
        style={{
          width: 200,
          flexShrink: 0,
          background: "var(--bg-surface-2)",
          borderRight: "0.5px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          padding: "20px 14px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", padding: "0 6px 24px" }}>
          <BambooWordmark />
        </div>

        <nav style={{ display: "flex", flexDirection: "column", gap: 2, flex: 1 }}>
          {NAV.map((item) => {
            const active = item.match ? item.match(path) : path.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "9px 10px",
                  borderRadius: "var(--radius-sm)",
                  fontSize: 12,
                  fontWeight: active ? 500 : 400,
                  background: active ? "var(--bg-accent-muted)" : "transparent",
                  color: active ? "var(--green)" : "var(--text-muted)",
                  transition: "color 120ms ease, background 120ms ease",
                }}
                onMouseEnter={(e) => {
                  if (!active) (e.currentTarget as HTMLAnchorElement).style.color = "var(--text-secondary)";
                }}
                onMouseLeave={(e) => {
                  if (!active) (e.currentTarget as HTMLAnchorElement).style.color = "var(--text-muted)";
                }}
              >
                <span style={{ display: "inline-flex", width: 16, height: 16 }}>{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <Link
          to="/account"
          aria-label="Open account settings"
          style={{
            borderTop: "0.5px solid var(--border)",
            paddingTop: 14,
            marginTop: 14,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "14px 8px 10px",
            borderRadius: "var(--radius-sm)",
            background: path.startsWith("/account") ? "var(--bg-accent-muted)" : "transparent",
            transition: "background 120ms ease",
            cursor: "pointer",
          }}
          onMouseEnter={(e) => {
            if (!path.startsWith("/account")) {
              (e.currentTarget as HTMLAnchorElement).style.background =
                "rgba(255,255,255,0.02)";
            }
          }}
          onMouseLeave={(e) => {
            if (!path.startsWith("/account")) {
              (e.currentTarget as HTMLAnchorElement).style.background = "transparent";
            }
          }}
        >
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: "50%",
              background: "var(--bg-accent-muted)",
              color: "var(--green)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.02em",
              flexShrink: 0,
            }}
          >
            {initials(user?.displayName, user?.phoneNumber)}
          </div>
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: path.startsWith("/account") ? "var(--green)" : "var(--text-primary)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                letterSpacing: "-0.01em",
              }}
            >
              {user?.displayName ?? "Guest"}
            </span>
            <span
              style={{
                fontSize: 10,
                color: "var(--text-muted)",
                fontFamily: "ui-monospace, monospace",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {user?.phoneNumber ?? "—"}
            </span>
          </div>
        </Link>
      </aside>

      <main
        style={{
          flex: 1,
          overflowY: "auto",
          padding: 24,
          background: "var(--bg-base)",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        {children}
      </main>
    </div>
  );
}
