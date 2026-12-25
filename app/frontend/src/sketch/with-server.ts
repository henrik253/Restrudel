// with-server.ts — this page with the Restrudel server and Strudel's own
// editor. Loaded before page.js, which finds both in converter.ts.
import { use } from './converter.ts';
import * as editor from './editor.ts';
import { Server } from './server.ts';

use(new Server(), editor);
