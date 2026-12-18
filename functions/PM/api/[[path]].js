import { handleApi } from '../../_lib/app.js';

export function onRequest(context) {
  return handleApi(context);
}
