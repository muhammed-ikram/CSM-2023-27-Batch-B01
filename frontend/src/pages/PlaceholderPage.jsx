import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';

export function PlaceholderPage({ title, description, phase }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          <Badge variant="default">{phase}</Badge>
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-slate-600">
          This route is scaffolded in Phase 0. Its interactive functionality will be implemented in{' '}
          <span className="font-medium text-slate-900">{phase}</span>.
        </p>
      </CardContent>
    </Card>
  );
}
