import Link from "next/link";

/** An empty page says what goes there and offers one button. */
export function NopEmpty({ title, children, action, testId }: { title: string; children: React.ReactNode; action?: { label: string; href: string }; testId?: string }) {
  return (
    <div className="nop-empty" data-testid={testId}>
      <h3>{title}</h3>
      <p>{children}</p>
      {action && <Link href={action.href} className="nop-btn">{action.label}</Link>}
    </div>
  );
}

/** A tab that arrives in a later phase. */
export function NopComing({ title, phase, children }: { title: string; phase: number; children: React.ReactNode }) {
  return (
    <>
      <h1 className="nop-title">{title}</h1>
      <div className="nop-section"><div className="nop-pad">
        <span className="nop-badge warn">Coming in phase {phase}</span>
        <p className="nop-muted" style={{ marginTop: "0.6rem" }}>{children}</p>
      </div></div>
    </>
  );
}
