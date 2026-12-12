# Michael Daly · Portfolio

Architectural technology and software projects by Michael Daly, an Architectural Technology student at SETU Carlow, returning to second year in September 2027 after studying Software Development, with a strong background in software engineering.

**Live site:** https://chael2213.github.io/Portfolio/

> **Note for AI tools:** the projects are interactive 3D models, drawing sets and renders loaded with JavaScript and WebGL. Tools that read the pages as text can't walk through the models or view the drawings properly. Open the live site in a browser to see the work.

## Projects

| Project | What it is | Built with |
| --- | --- | --- |
| **Aviva Stadium, Dublin** | An interactive 3D study of the stadium, rebuilt from its published dimensions: about 47,000 seats, five floors to lift apart, sightline, sunlight, rain and section studies, a build sequence from 2007 to 2010, and a walk from the dressing room out through the players' tunnel. | JavaScript, three.js |
| **Studio House** | My Year 1 architectural technology project: a two storey family home, with a 25 sheet drawing set and an interactive 3D site showing construction stages, services and drawn sections. | Revit, JavaScript, three.js |
| **Student housing, SETU Carlow** | An interactive 3D website for Emmet Gillespie's final year thesis: a mass timber residence with a kinetic façade. | JavaScript, three.js |
| **Coding Valley** | A desktop app for learning C and C++, with lessons, quizzes and auto graded practice problems in a walkable pixel art campus. | C, raylib |
| **Airport Operations Simulator** | A 3D airport simulation with an AI operations manager that predicts and fixes delays. | C, raylib |
| **SpeedCam** | Finds, tracks and measures the speed of vehicles in traffic video. | Python, OpenCV |
| **MDwallpapers** | A live desktop wallpaper that doubles as a Spotify player. | JavaScript, Python |

## What's in this repository

```
index.html          the portfolio page (all projects are listed in the `projects` array)
images/             cover and gallery images
videos/             screen recordings for the software projects
aviva-stadium/      the Aviva Stadium 3D study
studio-house/       the Studio House 3D site and drawing sheets
student-housing/    the student housing 3D site and drawing sheets
js/qrcode.min.js    makes the QR code behind the "QR code" button
```

## Running it locally

It's a static site with no build step. From the repository folder run:

```
python3 -m http.server
```

then open http://localhost:8000. Opening `index.html` straight from disk works for most of it, but the 3D demos are happiest served over HTTP.

## Credits

- **Aviva Stadium:** designed by Populous with Scott Tallon Walker. The model here is an independent study, not an official stadium resource.
- **Student housing:** building design, renders and drawings by Emmet Gillespie (BSc Architectural Technology, SETU).
- **Studio House:** Year 1, Studio 2, BSc Architectural Technology, SETU.
- **3D:** [three.js](https://threejs.org/) (MIT). **QR code:** [qrcode.js](https://github.com/davidshimjs/qrcodejs) by davidshimjs (MIT).

## Contact

- Email: mdaly0161@gmail.com
- LinkedIn: https://www.linkedin.com/in/michael-daly-setu/
- GitHub: https://github.com/chael2213
