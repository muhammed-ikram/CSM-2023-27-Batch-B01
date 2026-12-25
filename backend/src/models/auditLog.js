import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true, default: () => new Date(), immutable: true },
    actorId: { type: String, required: true, immutable: true },
    action: { type: String, required: true, immutable: true },
    sessionId: { type: String, default: null, immutable: true },
    traceId: { type: String, default: null, immutable: true },
    meta: { type: mongoose.Schema.Types.Mixed, default: () => ({}), immutable: true },
  },
  { collection: 'audit_logs', versionKey: false, timestamps: false }
);

auditLogSchema.index({ at: -1 });
auditLogSchema.index({ action: 1, at: -1 });
auditLogSchema.index({ actorId: 1, at: -1 });
auditLogSchema.index({ sessionId: 1, at: 1 });

function appendOnly(operation) {
  return function blockMutation() {
    throw new Error(`audit_logs is append-only: ${operation} is not allowed`);
  };
}

const QUERY_MUTATIONS = [
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'deleteOne',
  'deleteMany',
];
for (const op of QUERY_MUTATIONS) {
  auditLogSchema.pre(op, { query: true, document: false }, appendOnly(op));
}
// Document-level update and delete (doc.updateOne(), doc.deleteOne()).
auditLogSchema.pre('updateOne', { document: true, query: false }, appendOnly('document.updateOne'));
auditLogSchema.pre('deleteOne', { document: true, query: false }, appendOnly('document.deleteOne'));
// Re-saving an existing document is an update.
auditLogSchema.pre('save', function blockResave() {
  if (!this.isNew)
    throw new Error('audit_logs is append-only: save of an existing entry is not allowed');
});
// Bulk writes may only contain inserts.
auditLogSchema.pre('bulkWrite', function blockBulk(ops) {
  const list = Array.isArray(ops) ? ops : [];
  if (list.some((op) => !('insertOne' in op))) {
    throw new Error('audit_logs is append-only: bulkWrite may only contain insertOne');
  }
});

export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);
