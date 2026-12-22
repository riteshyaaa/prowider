export function Badge({ value }: { value: string }) {
  const tone = ["ACTIVE", "ALLOCATED", "PROCESSED", "SENT", "SUCCESS"].includes(value) ? "good"
    : ["FAILED", "INACTIVE", "EXPIRED"].includes(value) ? "bad" : value === "PENDING" ? "wait" : "";
  return <span className={"badge " + tone}>{value.replaceAll("_", " ")}</span>;
}

export function pendingMessage(reason: string | null) {
  const [code, id] = (reason ?? "").split(":");
  switch (code) {
    case "SERVICE_REQUIRED": return "A service must be selected before allocation.";
    case "MANDATORY_PROVIDER_INACTIVE": return "Required Provider " + id + " is inactive.";
    case "MANDATORY_PROVIDER_QUOTA_EXHAUSTED": return "Required Provider " + id + " has used its quota.";
    case "MANDATORY_PROVIDER_PERIOD_REQUIRED": return "Required Provider " + id + " needs a current quota period.";
    case "INSUFFICIENT_OPTIONAL_PROVIDERS": return "Too few eligible optional providers have capacity.";
    default: return "Awaiting allocation.";
  }
}

export function displayTime(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}
