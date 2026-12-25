// alone.js: this page without the Restrudel server, with its own small listener. ALONE=1 puts it
// in the place of with-server.ts (vite.config.ts); scripts/try-the-new-frontend.sh does that.
import { use } from './converter.ts';
import * as editor from './editor.ts';
import { listener } from './listener.js';

use(listener, editor);
