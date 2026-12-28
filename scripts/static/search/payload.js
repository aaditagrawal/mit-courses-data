// Column format of the index file. unpack() ships to the browser, pack() runs at build time only.
// [titles, degrees, department names, department runs, codes], '|' separated. Any other JSON shape passes through.
//   codes: prefix letters when they change, then a..z for "previous number + 1..26" or 4 digits
//   titles: lower case (Brotli's dictionary is lower case) unless marked '~' = keep as is
export function unpack(p) {
  if (!p.length) return p;
  const [titles, deg, names, runs] = p.map((s) => s.split("|")),
    up = p[0].toUpperCase().split("|"),
    codes = p[4].match(/[A-Z]*(\d{4}|[a-z])/g),
    courses = [],
    degrees = [];
  let prefix = "",
    number = 0,
    left = 0,
    r = 0,
    department;
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i],
      k = c.search(/[^A-Z]/);
    if (k) prefix = c.slice(0, k);
    number = c[k] > "9" ? number + c.charCodeAt(k) - 96 : +c.slice(k);
    if (!left) {
      department = names[parseInt(runs[r][0], 36)];
      left = +runs[r++].slice(1);
    }
    left--;
    courses.push({
      code: prefix + " " + (number + "").padStart(4, "0"),
      title: titles[i][0] === "~" ? titles[i].slice(1) : up[i],
      department,
    });
  }
  for (let i = 0; i < deg.length; i += 3)
    degrees.push({ slug: deg[i], title: deg[i + 1], department: deg[i + 2] });
  return { courses, degrees };
}

export function pack(data) {
  const plain = JSON.stringify(data);
  try {
    const { courses, degrees } = data,
      names = [...new Set(courses.map((x) => x.department))],
      runs = [];
    let codes = "",
      prefix = "",
      number = 0,
      run;
    for (const x of courses) {
      const [, p, d] = x.code.match(/^([A-Z]+) (\d{4})$/),
        step = +d - number,
        k = names.indexOf(x.department);
      if (p !== prefix) codes += prefix = p;
      codes += step > 0 && step < 27 ? String.fromCharCode(96 + step) : d;
      number = +d;
      if (run?.k === k) run.n++;
      else runs.push((run = { k, n: 1 }));
    }
    const packed = [
      courses.map(({ title: t }) =>
        t[0] !== "~" && t.toLowerCase().toUpperCase() === t ? t.toLowerCase() : "~" + t,
      ),
      degrees.flatMap((x) => [x.slug, x.title, x.department]),
      names,
      runs.map((r) => r.k.toString(36) + r.n),
    ]
      .map((a) => a.join("|"))
      .concat(codes);
    if (JSON.stringify(unpack(JSON.parse(JSON.stringify(packed)))) === plain)
      return JSON.stringify(packed);
  } catch {}
  return plain; // data the columns cannot carry exactly is shipped as it was
}
