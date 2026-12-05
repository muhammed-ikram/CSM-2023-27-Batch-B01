import mongoose from 'mongoose';
import { DEPARTMENTS, ROLES, USER_DEPARTMENTS } from '../config/policyDefaults.js';

function stripSensitive(_doc, ret) {
  delete ret.passwordHash;
  return ret;
}

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      required: true,
      enum: ROLES,
    },
    department: {
      type: String,
      required: true,
      enum: DEPARTMENTS,
      validate: {
        validator(value) {
          if (this.role === 'admin') {
            return DEPARTMENTS.includes(value);
          }
          return USER_DEPARTMENTS.includes(value);
        },
        message: 'Only admin users may have department "all".',
      },
    },
    active: {
      type: Boolean,
      default: true,
    },
    createdAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  {
    collection: 'users',
    versionKey: false,
    timestamps: false,
    toJSON: { transform: stripSensitive },
    toObject: { transform: stripSensitive },
  }
);

export const User = mongoose.models.User || mongoose.model('User', userSchema);
