import { Badge, type BadgeTone } from "@/components/ui/badge";
import { failedSoftNodes } from "@/agent/fail-soft";
import type { Classification, ProposedAction } from "@/agent/schemas";

/** Title-case a snake_case domain value: "pending_approval" -> "Pending approval". */
function humanize(value: string): string {
  const spaced = value.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const RUN_STATUS_TONE: Record<string, BadgeTone> = {
  running: "slate",
  pending_approval: "amber",
  approved: "violet",
  executed: "emerald",
  rejected: "slate",
  failed: "red",
};

export function RunStatusBadge({ status }: { status: string }) {
  return (
    <Badge tone={RUN_STATUS_TONE[status] ?? "slate"}>{humanize(status)}</Badge>
  );
}

const CATEGORY_TONE: Record<string, BadgeTone> = {
  support_question: "slate",
  bug_report: "red",
  feature_request: "emerald",
  billing_issue: "amber",
  abuse: "red",
  spam: "slate",
  other: "slate",
};

export function CategoryBadge({ category }: { category: string }) {
  return (
    <Badge tone={CATEGORY_TONE[category] ?? "slate"}>
      {humanize(category)}
    </Badge>
  );
}

const HEALTH_TONE: Record<string, BadgeTone> = {
  green: "emerald",
  yellow: "amber",
  red: "red",
};

export function ProductHealthBadge({ status }: { status: string }) {
  return (
    <Badge tone={HEALTH_TONE[status] ?? "slate"}>{humanize(status)}</Badge>
  );
}

/**
 * "Needs attention" when an LLM node fell back to its fail-soft default
 * (agent/fail-soft.ts): the run is in the queue, but what it shows is a
 * default, not the agent's work. Renders nothing for a healthy run.
 */
export function NeedsAttentionBadge({
  classification,
  proposedAction,
}: {
  classification: Classification | null;
  proposedAction?: ProposedAction | null;
}) {
  const nodes = failedSoftNodes({ classification, proposedAction });
  if (nodes.length === 0) return null;
  return (
    <Badge tone="red">
      Needs attention: {nodes.map((n) => n.replace(/_/g, " ")).join(", ")} failed
    </Badge>
  );
}
