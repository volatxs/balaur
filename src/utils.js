import * as fs from "node:fs";
import * as path from "node:path";
import * as process from "node:process";

export function fileRead(filePath) {
	try {
		return fs.readFileSync(filePath, {encoding: "utf8"});
	} catch {
		return null;
	}
}

export function pathNormalize(...pathParts) {
	return path.normalize(path.resolve(...pathParts));
}

export function pathMake(...pathParts) {
	let pathFull = pathNormalize(...pathParts);
	let pathRel = path.relative(process.cwd(), pathFull);

	return (pathRel.length <= pathFull.length) ? pathRel : pathFull;
}

export function pathContains(pathContainer, pathTarget) {
	let pathRel = path.relative(pathContainer, pathTarget);

	return pathRel && !pathRel.startsWith(".");
}

export function pathRelative(pathParent, pathChild) {
	return path.relative(pathParent, pathChild);
}

export function pathToUniversal(pathStr) {
	return pathNormalize(pathStr).split(path.sep).join(path.posix.sep);
}

export function pathToLocal(pathStr) {
	return pathNormalize(pathStr).split(path.posix.sep).join(path.sep);
}

export function pathExt(pathStr) {
	return path.extname(pathStr);
}

export function pathFrom(pathContainer, pathChild) {
	return pathNormalize(pathRelative(pathContainer, pathChild));
}
