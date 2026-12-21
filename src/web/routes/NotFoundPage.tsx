import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';

export function NotFoundPage() {
  return (
    <StatePanel
      title="This page doesn't exist"
      action={
        <Button asChild variant="secondary">
          <Link to="/">Go to the Request board</Link>
        </Button>
      }
    >
      Check the address, or use the menu on the left.
    </StatePanel>
  );
}
