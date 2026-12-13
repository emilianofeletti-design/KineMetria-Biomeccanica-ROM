# KineMetria — Biomeccanica 3D & Calcolo ROM

**KineMetria** è un'applicazione web di biomeccanica e cinematica articolare per l'analisi dei 5 grandi esercizi fondamentali (**Squat**, **Panca Piana**, **Stacco da Terra**, **Military Press**, **Trazioni alla Sbarra**).

Inserendo le proprie misure antropometriche (statura, peso, femore, tibia, busto, omero, avambraccio, spalle e spessore torace), l'app calcola in tempo reale ROM verticale, lavoro meccanico, bracci di leva, coppie articolari (N·m) e attivazione muscolare su un **atlante anatomico umano 3D ad alta fedeltà** ruotabile a 360°.

---

## Funzionalità Principali

- **Atlante Anatomico 3D HD (360°)**: rigging scheletrico GPU basato su **BodyParts3D** (`177` muscoli e tendini + `242` ossa umane reali), con modalità **Écorché**, **X-Ray** e **Scheletro**, oltre alle proiezioni **2D Sagittale**, **2D Frontale** e **2D Doppia**.
- **Illuminazione Muscolare EMG Dinamica**: i singoli gruppi muscolari cambiano colore e intensità in tempo reale in base al carico, alla fase della ripetizione, alla variante e allo stile scelto (es. High-Bar vs Low-Bar, Regular vs Sumo).
- **Assetto Continuo Piedi & Presa**: slider in tempo reale per **Distanza Piedi (cm)**, **Intra/Extra-Rotazione Piedi (`-15°` → `+45°`)** e **Larghezza Presa Bilanciere/Sbarra (cm)** con ricalcolo automatico di postura 3D, ROM, coppie e reclutamento muscolare.
- **Baricentro (CoM) & Bracci di Leva 3D**: visualizzazione live del centro di massa del sistema, filo a piombo gravitazionale, proiezione sul mesopiede e vettori orizzontali dei bracci di leva (Anca, Ginocchio, L5/S1, Spalla, Gomito).
- **Confronto Fantasma 3D**: sovrapposizione olografica a 360° per confrontare varianti (es. *vs Low-Bar*, *vs Stile Sumo*, *vs Stance Largo*, *vs Forma Corretta*) con delta numerico su ROM e inclinazione busto.
- **Simulatore Errori Tecnici & Stress Articolare**: simula compensi realistici (valgo ginocchia, butt-wink, cifosi lombare nello stacco, barra lontana, gomiti a 90° in panca, oscillazione nelle trazioni) mostrando deformazioni 3D e avvisi di sovraccarico.
- **Profilazione Antropometrica, Grafici & Export CSV**: curve di coppia articolare con *sticking point*, consigli personalizzati sulle leve, velocità di riproduzione (`0.25x`, `0.5x`, `1x`, `1.5x`) ed esportazione CSV.

---

## Stack Tecnologico

- **React 19** + **TypeScript**
- **Vite** (build statica SPA)
- **Three.js** (rendering WebGL 3D, `GLTFLoader`, `OrbitControls`, skinning GPU)
- **Tailwind CSS v4**
- **Lucide React**

---

## Sviluppo Locale

### Prerequisiti
- **Node.js 20+** (consigliato Node 22)
- **npm**

### Comandi

```bash
# 1. Installa le dipendenze
npm install

# 2. Avvia il server di sviluppo (http://localhost:3000)
npm run dev

# 3. Verifica TypeScript
npm run lint

# 4. Genera la build di produzione in dist/
npm run build

# 5. Anteprima locale della build statica
npm run preview
```

---

## Pubblicazione su GitHub Pages tramite GitHub Actions

Il repository è già configurato per il deploy automatico su **GitHub Pages** tramite il workflow `.github/workflows/deploy-pages.yml`.

### Passaggi per pubblicare il sito

1. **Carica il progetto su GitHub** sul branch `main`:
   ```bash
   git init
   git add .
   git commit -m "Initial commit: KineMetria 3D Biomechanics"
   git branch -M main
   git remote add origin https://github.com/<TUO-UTENTE>/<TUO-REPO>.git
   git push -u origin main
   ```
2. **Abilita GitHub Pages con GitHub Actions**:
   - Apri il repository su GitHub e vai su **Settings → Pages**.
   - Nella sezione **Build and deployment → Source**, seleziona **GitHub Actions**.
3. **Deploy automatico**:
   - Ogni push su `main` (o avvio manuale dalla scheda **Actions → Deploy to GitHub Pages → Run workflow**) esegue `npm run lint`, compila il sito con il `base_path` corretto per il tuo repository (`VITE_BASE_PATH`) e pubblica `dist/` su GitHub Pages.
   - Al termine del workflow, l'app sarà raggiungibile all'indirizzo:
     `https://<TUO-UTENTE>.github.io/<TUO-REPO>/`

> **Nota sui percorsi statici**: `vite.config.ts` e il loader 3D (`import.meta.env.BASE_URL`) risolvono automaticamente sia gli asset JS/CSS che i modelli 3D (`public/models/muscles.glb` e `public/models/skeleton.glb`) su qualsiasi sottocartella di GitHub Pages o dominio personalizzato. È inoltre presente `public/.nojekyll` per disabilitare Jekyll.

---

## Struttura del Progetto

```text
.
├── .github/workflows/
│   └── deploy-pages.yml          # Workflow GitHub Actions per GitHub Pages
├── public/
│   ├── .nojekyll                 # Disabilita elaborazione Jekyll su GitHub Pages
│   └── models/
│       ├── muscles.glb           # 177 muscoli e tendini BodyParts3D
│       ├── skeleton.glb          # 242 ossa umane BodyParts3D
│       └── ATTRIBUTION.md        # Licenza e attribuzione BodyParts3D
├── src/
│   ├── biomechanics/             # Solutori cinematici 2D/3D, rig GPU, muscoli, advisor
│   ├── components/               # Viewport 3D, Stage, controlli antropometrici, grafici
│   ├── App.tsx
│   └── main.tsx
├── index.html
├── vite.config.ts
└── package.json
```

---

## Attribuzione & Licenze

- **Modelli Anatomici 3D (`public/models/muscles.glb`, `public/models/skeleton.glb`)**: derivati da **BodyParts3D**, © The Database Center for Life Science (DBCLS), rilasciati con licenza [CC BY-SA 2.1 Japan](https://creativecommons.org/licenses/by-sa/2.1/jp/deed.en). Consulta [public/models/ATTRIBUTION.md](public/models/ATTRIBUTION.md) per i dettagli completi di provenienza e licenza.
