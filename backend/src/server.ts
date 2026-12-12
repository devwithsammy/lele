import mongoose from 'mongoose';
import { app } from './app';
import { config } from './config';
import { Signup } from './signup.model';

async function main() {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 5000 });
  await Signup.init(); // make sure the unique email index exists
  app.listen(config.port, () => console.log(`Lele API on http://localhost:${config.port}`));
}

main().catch((error) => {
  console.error('Failed to start. Is MongoDB running?', error.message);
  process.exit(1);
});
