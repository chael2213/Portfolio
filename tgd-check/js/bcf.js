// Builds a BCF 2.1 file (a ZIP of XML topics) so issues can be opened in Revit, Solibri,
// BIMcollab, ACC and other coordination tools, each pointing at the element by its IFC GlobalId.
import { writeZip, listZip, extractZip } from './zip.js';

const x = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
function uuid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  (globalThis.crypto || { getRandomValues: (a) => a.map(() => Math.floor(Math.random() * 256)) }).getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// The same element in the same project always gets the same topic GUID, so a BCF file that went
// round Revit, BIMcollab or Solibri can be matched back to the issue it came from.
export function topicGuid(projectKey, elementGuid) {
  const str = `${projectKey}|${elementGuid}`;
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  const hex = [h1 ^ h2 ^ h3 ^ h4, h2 ^ h1, h3 ^ h1, h4 ^ h1].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  const b = hex.split('');
  b[12] = '5'; b[16] = ((parseInt(b[16], 16) & 0x3) | 0x8).toString(16);
  const x2 = b.join('');
  return `${x2.slice(0, 8)}-${x2.slice(8, 12)}-${x2.slice(12, 16)}-${x2.slice(16, 20)}-${x2.slice(20, 32)}`;
}

// issues: [{ no, guid, topic, status, name, storey, summary, description, labels, comments, location: {x,y,z}|null }]
export function buildBcf({ issues, projectName, projectGuid, fileName, author }) {
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files = [
    { name: 'bcf.version', data: '<?xml version="1.0" encoding="UTF-8"?>\n<Version VersionId="2.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="version.xsd"><DetailedVersion>2.1</DetailedVersion></Version>\n' },
    { name: 'project.bcfp', data: `<?xml version="1.0" encoding="UTF-8"?>\n<ProjectExtension xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="project.xsd"><Project ProjectId="${x(uuid())}"><Name>${x(projectName || fileName)}</Name></Project><ExtensionSchema></ExtensionSchema></ProjectExtension>\n` },
  ];
  for (const it of issues) {
    const tg = it.topic || uuid(), vp = uuid();
    const title = `${it.no ? `#${it.no} ` : ''}${it.name}: ${it.summary}`;
    files.push({ name: `${tg}/markup.bcf`, data: `<?xml version="1.0" encoding="UTF-8"?>
<Markup xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="markup.xsd">
<Header><File${projectGuid && projectGuid.length === 22 ? ` IfcProject="${x(projectGuid)}"` : ''} isExternal="true"><Filename>${x(fileName)}</Filename><Date>${now}</Date></File></Header>
<Topic Guid="${tg}" TopicType="Issue" TopicStatus="${it.accepted ? 'Closed' : 'Open'}">
<Title>${x(title.slice(0, 250))}</Title>
<Priority>${it.status === 'fail' ? 'Critical' : 'Normal'}</Priority>
${(it.labels || []).map((l) => `<Labels>${x(l)}</Labels>`).join('')}
<CreationDate>${now}</CreationDate>
<CreationAuthor>${x(author || 'TGD Check')}</CreationAuthor>
<Description>${x(it.description)}</Description>
</Topic>
${(it.comments || []).map((cm) => `<Comment Guid="${x(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cm.guid || '') ? cm.guid : uuid())}"><Date>${x(cm.date || now)}</Date><Author>${x(cm.author || 'Unknown')}</Author><Comment>${x(cm.text)}</Comment></Comment>`).join('\n')}
<Viewpoints Guid="${vp}"><Viewpoint>viewpoint.bcfv</Viewpoint></Viewpoints>
</Markup>
` });
    const cam = it.location ? (() => {
      const { x: cx, y: cy, z: cz } = it.location;
      return `<PerspectiveCamera><CameraViewPoint><X>${(cx - 6).toFixed(3)}</X><Y>${(cy - 6).toFixed(3)}</Y><Z>${(cz + 6).toFixed(3)}</Z></CameraViewPoint><CameraDirection><X>0.577</X><Y>0.577</Y><Z>-0.577</Z></CameraDirection><CameraUpVector><X>0.408</X><Y>0.408</Y><Z>0.816</Z></CameraUpVector><FieldOfView>60</FieldOfView></PerspectiveCamera>`;
    })() : '';
    files.push({ name: `${tg}/viewpoint.bcfv`, data: `<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="${vp}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="visinfo.xsd">
<Components>${(() => { const comps = (it.guids && it.guids.length ? it.guids : [it.guid]).filter((g) => /^[0-9A-Za-z_$]{22}$/.test(g)).slice(0, 200); return comps.length ? `<Selection>${comps.map((g) => `<Component IfcGuid="${x(g)}"/>`).join('')}</Selection>` : ''; })()}<Visibility DefaultVisibility="true"/></Components>
${cam}
</VisualizationInfo>
` });
  }
  return writeZip(files);
}

// ---------------- import ----------------

const unx = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tagText = (xml, tag) => { const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`)); return m ? unx(m[1].trim()) : ''; };
const attr = (xml, tag, name) => { const m = xml.match(new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`)); return m ? unx(m[1]) : ''; };

// Reads a BCF 2.x file: each topic's GUID, status, title, comments and selected IFC GlobalIds
export async function readBcf(buffer) {
  const entries = listZip(buffer);
  const dec = new TextDecoder('utf-8');
  const byFolder = new Map();
  for (const e of entries) {
    const parts = e.name.split('/');
    if (parts.length < 2) continue;
    const folder = parts[0];
    let f = byFolder.get(folder); if (!f) byFolder.set(folder, (f = { files: [] }));
    f.files.push(e);
  }
  const topics = [];
  for (const [folder, f] of byFolder) {
    const mk = f.files.find((e) => /markup\.bcf$/i.test(e.name));
    if (!mk) continue;
    const xml = dec.decode(await extractZip(buffer, mk));
    const topicXml = (xml.match(/<Topic\b[\s\S]*?<\/Topic>/) || [''])[0];
    const comments = [];
    for (const m of xml.matchAll(/<Comment\b([^>]*)>([\s\S]*?)<\/Comment>\s*(?=<Comment\b|<Viewpoints|<\/Markup)/g)) {
      const head = m[1], body = m[2];
      const g = (head.match(/Guid="([^"]*)"/) || [])[1] || '';
      const text = (body.match(/<Comment>([\s\S]*?)<\/Comment>/) || [])[1];
      comments.push({ guid: g, date: tagText(body, 'Date'), author: tagText(body, 'Author'), text: unx((text ?? '').trim()) });
    }
    const guids = new Set();
    for (const v of f.files.filter((e) => /\.bcfv$/i.test(e.name))) {
      const vx = dec.decode(await extractZip(buffer, v));
      for (const m of vx.matchAll(/IfcGuid="([^"]{22})"/g)) guids.add(m[1]);
    }
    topics.push({
      guid: attr(topicXml, 'Topic', 'Guid') || folder,
      status: attr(topicXml, 'Topic', 'TopicStatus') || tagText(topicXml, 'TopicStatus'),
      title: tagText(topicXml, 'Title'),
      modifiedBy: tagText(topicXml, 'ModifiedAuthor'),
      comments: comments.filter((c) => c.text),
      guids: [...guids],
    });
  }
  return topics;
}

export const CLOSED = /closed|resolved|done|fixed|complete|accepted|approved/i;
