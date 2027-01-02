import mongoose, { Schema, model } from "mongoose";
export const User = model(
  "User",
  new Schema({
    email: { type: String, unique: true, required: true },
    password: { type: String, required: true },
    admin: { type: Boolean, unique: true, sparse: true },
    settings: Schema.Types.Mixed,
    dot: { type: String, index: true },
  }),
);
export const Session = model(
  "Session",
  new Schema({
    owner: String,
    device: String,
    refresh: { type: String, unique: true },
    expires: { type: Date, expires: 0 },
  }),
);
// Each portfolio is an aggregate. Optimistic concurrency protects the full replay.
const schema = new Schema(
  {
    owner: { type: String, required: true },
    kind: { type: String, required: true },
    key: { type: String, required: true },
    data: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true, optimisticConcurrency: true },
);
schema.index({ owner: 1, kind: 1, key: 1 }, { unique: true });
schema.index({ owner: 1, kind: 1, createdAt: -1 });
schema.index({ owner: 1, kind: 1, "data.eventTime": -1, _id: -1 });
export const RecordModel = model("Record", schema);
export async function connect(uri: string) {
  await mongoose.connect(uri);
  await Promise.all([User.init(), Session.init(), RecordModel.init()]);
}
