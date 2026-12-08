# E-Tongue---Adulteration-Detection

etongue-console/
├── package.json              project name, start command and the 2 libraries
├── backend/
│   ├── server.js             web server: REST API + WebSocket stream
│   ├── simulator.js          makes the 25–40 minute simulated run
│   └── data/
│       ├── beverages.json    baselines + reference parameters + FSSAI limits
│       └── recordings.json   runs you save with "Save to recorded data"
└── frontend/
    ├── index.html            page layout
    ├── styles.css            colours, fonts and layout
    └── app.js                page logic: talks to the backend
