// Single Sentinel chat handler lives in ./chat/index.js.
// This file exists so /api/chat resolves to the same handler.
import handler from './chat/index';

export const config = { maxDuration: 60 };

export default handler;
