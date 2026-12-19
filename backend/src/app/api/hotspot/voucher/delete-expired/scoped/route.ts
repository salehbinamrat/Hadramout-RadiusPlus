// Old servers delete every expired voucher for any POST to the parent route.
// Use this distinct URL for both actions so a preview on an older server fails closed.
export { POST } from '../route';
