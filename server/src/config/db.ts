import mongoose from 'mongoose';
import { seedAdmin } from './seedAdmin.js';

export const connectDB = async (): Promise<void> => {
    try{
        // Schema index declarations are intentionally not applied automatically.
        // Session indexes require a separately reviewed deployment migration.
        const conn = await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI || '', { autoIndex: false });
        console.log(`MongoDB Connected : ${conn.connection.host}`);
        await seedAdmin();
    }catch(error){
        console.error(`Database connection error: ${error}`);
        process.exit(1);
    }
};
