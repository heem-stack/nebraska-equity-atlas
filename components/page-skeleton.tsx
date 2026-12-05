export default function PageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="container skeleton">
      <div className="skeleton-block skeleton-block--title" />
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className={`skeleton-block ${i % 2 === 0 ? 'skeleton-block--wide' : 'skeleton-block--med'}`}
        />
      ))}
    </div>
  );
}
