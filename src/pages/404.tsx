import { useRouter } from 'next/router';
import { EmptyState } from '~/components/EmptyState';

export default function NotFound() {
  const router = useRouter();
  return <EmptyState id="not-found" onAction={() => void router.push('/')} />;
}
