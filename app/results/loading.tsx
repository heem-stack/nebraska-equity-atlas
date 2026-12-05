export const runtime = 'edge';
import PageSkeleton from '@/components/page-skeleton';
export default function Loading() {
  return <PageSkeleton rows={8} />;
}
