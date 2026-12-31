import { buffer } from "node:stream/consumers";
import { openPromise } from "yauzl";

export async function readZip(filename) {
	const zip = await openPromise(filename);
	const contents = new Map();
	for await (const entry of zip.eachEntry()) {
		const stream = await zip.openReadStreamPromise(entry);
		contents.set(entry.fileName, await buffer(stream));
	}
	return contents;
}
