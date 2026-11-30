import { Schema, type Connection } from 'mongoose';

const schema = new Schema(
  { _id: { type: String, required: true }, name: { type: String, required: true } },
  { timestamps: true, collection: 'holidays' },
);

export function holidayModel(connection: Connection) {
  return connection.model('Holiday', schema);
}
