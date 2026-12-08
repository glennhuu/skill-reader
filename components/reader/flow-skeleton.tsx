export function FlowSkeleton({ message = "正在加载流程图…" }: { message?: string }) {
  return <div className="flow-placeholder" role="status">
    <p>{message}</p><div aria-hidden="true"><i /><i /><i /></div>
  </div>;
}

