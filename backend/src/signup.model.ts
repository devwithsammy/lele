import { Schema, model } from 'mongoose';

const signupSchema = new Schema(
  { email: { type: String, required: true, unique: true, lowercase: true, trim: true } },
  { timestamps: true },
);

export const Signup = model('Signup', signupSchema);
