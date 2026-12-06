// Node module hooks: maps js/backend.js's gstatic imports to the firebase package in node_modules, so the suites can
// run the real browser module. Pinned to the version in the URLs; package.json pins the same version.
const GSTATIC = /^https:\/\/www\.gstatic\.com\/firebasejs\/13\.4\.0\/firebase-(app|firestore|storage)\.js$/;

export async function resolve(specifier, context, next) {
  const m = GSTATIC.exec(specifier);
  return next(m ? `firebase/${m[1]}` : specifier, context);
}
