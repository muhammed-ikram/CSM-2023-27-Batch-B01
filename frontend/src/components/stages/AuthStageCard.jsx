import { formatClearanceName, formatRetrievalScope } from '../../lib/format';
import { Badge } from '../ui/Badge';
import { KeyValueList } from '../ui/KeyValueList';

export function AuthStageCard({ output }) {
  if (!output) {
    return <p className="text-xs text-slate-500">No authentication details available.</p>;
  }

  const clearanceLabel = formatClearanceName(output.clearance);
  const scopeText = formatRetrievalScope(output.scope);

  return (
    <KeyValueList
      items={[
        { label: 'User', value: output.name || output.userId },
        {
          label: 'Role',
          value: (
            <Badge variant="accent" className="capitalize">
              {output.role}
            </Badge>
          ),
        },
        { label: 'Department', value: output.department },
        {
          label: 'Clearance',
          value: <Badge variant="outline">{clearanceLabel}</Badge>,
        },
        { label: 'Retrieval Scope', value: scopeText },
      ]}
    />
  );
}
