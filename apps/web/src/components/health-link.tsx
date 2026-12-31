'use client';

import { Button } from '@/components/ui/button';

export interface HealthLinkProps {
  readonly href: string;
}

/** Client-side link control; receives its URL from the server component as a prop. */
export function HealthLink({ href }: HealthLinkProps) {
  return (
    <Button asChild className="h-10 px-4">
      <a href={href}>Check API health</a>
    </Button>
  );
}
