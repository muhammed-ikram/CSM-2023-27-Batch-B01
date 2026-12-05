import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * Start an in-memory MongoDB and connect Mongoose to it. Never touches MONGODB_URI / Atlas.
 * @param {string[]} modelNames models whose indexes must exist before use
 */
export async function startMemoryDb(modelNames = []) {
  const server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri('sentinel_test'));
  for (const name of modelNames) {
    await mongoose.model(name).createIndexes();
  }
  return {
    server,
    async clear() {
      for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
    },
    async stop() {
      await mongoose.disconnect();
      await server.stop();
    },
  };
}
