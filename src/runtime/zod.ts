// Zod writes the code of each object schema as text for `new Function`, and Qt 5.15 cannot read that code because it is newer than ES2016. The build puts this file before the first schema.
import { config } from "zod";

config({ jitless: true });
