export function FlowSkeleton({ message = "Loading the flowchart…" }: { message?: string }) {
  return <div className="flow-placeholder" role="status">
    <p>{message}</p><div aria-hidden="true"><i /><i /><i /></div>
  </div>;
}
