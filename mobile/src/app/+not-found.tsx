import { EmptyState, Screen } from '@/components/ui';

export default function NotFound() {
  return (
    <Screen background="grouped">
      <EmptyState id="not-found" />
    </Screen>
  );
}
