// fahrwerk-release: 10
"use strict";

(() =>
{
    const dialog = document.getElementById("odometer-dialog");
    const fileInput = document.getElementById("odometer-photo");
    const takePhoto = document.getElementById("odometer-take-photo");
    const preview = document.getElementById("odometer-preview");
    const candidates = document.getElementById("odometer-candidates");
    const input = document.getElementById("odometer-value");
    const confirmButton = document.getElementById("odometer-confirm");
    const assets = new URL("vendor/tacho-ocr-7/", document.baseURI);
    let activeField;
    let scanNumber = 0;
    let previewUrl = "";
    let library;

    function loadOcr()
    {
        if (!library)
        {
            library = new Promise((resolve, reject) =>
            {
                const script = document.createElement("script");
                script.src = new URL("tesseract.min.js", assets);
                script.onload = () => resolve(window.Tesseract);
                script.onerror = () =>
                {
                    script.remove();
                    library = undefined;
                    reject(new Error("Die Texterkennung ist noch nicht verfügbar."));
                };
                document.head.append(script);
            });
        }
        return library;
    }

    function readCandidates(text)
    {
        const scores = new Map();
        for (const rawLine of text.split(/\r?\n/))
        {
            const line = rawLine.replace(/[\u00a0\u202f]/g, " ");
            const total = /\b(?:odo(?:meter)?|gesamt(?:kilometerstand)?|total)\b/i.test(line);
            if (!total && /\b(?:trip|tageskilometer|reichweite|range)\b/i.test(line))
            {
                continue;
            }
            const numbers = /(?:\d{1,3}(?:[ .,'’]\d{3})+|\d{1,7})(?:[,.]\d)?/g;
            for (const match of line.matchAll(numbers))
            {
                const start = match.index;
                const end = start + match[0].length;
                if (/[\d:.,]/.test(line[start - 1] ?? "") ||
                    /[\d:.,]/.test(line[end] ?? "") ||
                    /^\s*(?:%|km\s*\/|kwh\b|rpm\b)/i.test(line.slice(end)))
                {
                    continue;
                }
                const parts = match[0].match(/^(.*?)(?:[,.](\d))?$/);
                const whole = parts[1].replace(/[ .,'’]/g, "");
                const value = Number(whole + (parts[2] ? "." + parts[2] : ""));
                if (!Number.isFinite(value) || value > 3000000)
                {
                    continue;
                }
                const rank = (total ? 8 : 0) + (/^\s*km\b/i.test(line.slice(end)) ? 4 : 0) +
                    (whole.length >= 4 ? 2 : 0) + (parts[2] ? 0 : 1);
                scores.set(value, Math.max(scores.get(value) ?? 0, rank));
            }
        }
        return [...scores].sort((a, b) => b[1] - a[1]).slice(0, 6);
    }

    function showCandidates(values)
    {
        if (!values.length)
        {
            message("odometer-status", "Kein Kilometerstand erkannt. Versuche ein näher aufgenommenes Foto oder gib den Wert ein.", true);
            return;
        }
        const uniqueSuggestion = values.length === 1 || values[0][1] > values[1][1];
        if (uniqueSuggestion)
        {
            input.value = formatOdometer(values[0][0]);
            confirmButton.disabled = false;
        }
        if (values.length > 1)
        {
            for (const [value] of values)
            {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "secondary";
                button.textContent = formatOdometer(value) + " km";
                button.setAttribute("aria-pressed", String(uniqueSuggestion && value === values[0][0]));
                button.addEventListener("click", () =>
                {
                    for (const choice of candidates.children)
                    {
                        choice.setAttribute("aria-pressed", String(choice === button));
                    }
                    input.value = formatOdometer(value);
                    confirmButton.disabled = false;
                });
                candidates.append(button);
            }
            candidates.hidden = false;
        }
        message("odometer-status", uniqueSuggestion
            ? "Prüfe den Vorschlag und korrigiere ihn bei Bedarf."
            : "Mehrere Zahlen erkannt. Wähle den Gesamtkilometerstand oder gib ihn ein.");
    }

    function clearPhoto()
    {
        if (previewUrl)
        {
            URL.revokeObjectURL(previewUrl);
            previewUrl = "";
        }
        preview.removeAttribute("src");
        preview.hidden = true;
        fileInput.value = "";
    }

    async function scanPhoto(file)
    {
        const currentScan = ++scanNumber;
        clearPhoto();
        candidates.hidden = true;
        candidates.replaceChildren();
        input.value = "";
        confirmButton.disabled = input.disabled = takePhoto.disabled = true;
        message("odometer-status", "Kilometerstand wird auf diesem Gerät gelesen …");
        let worker;
        try
        {
            if (file.size > 24 * 1024 * 1024)
            {
                throw new Error("Foto zu groß.");
            }
            previewUrl = URL.createObjectURL(file);
            preview.src = previewUrl;
            await preview.decode();
            if (currentScan !== scanNumber)
            {
                return;
            }
            preview.hidden = false;
            const image = document.createElement("canvas");
            const scale = Math.min(1, 1500 / Math.max(preview.naturalWidth, preview.naturalHeight));
            image.width = Math.max(1, Math.round(preview.naturalWidth * scale));
            image.height = Math.max(1, Math.round(preview.naturalHeight * scale));
            image.getContext("2d").drawImage(preview, 0, 0, image.width, image.height);
            const tesseract = await loadOcr();
            worker = await new Promise((resolve, reject) =>
            {
                tesseract.createWorker("eng", 1, {
                    workerPath: new URL("worker.min.js", assets).href,
                    corePath: assets.href,
                    langPath: assets.href,
                    workerBlobURL: false,
                    cacheMethod: "none",
                    errorHandler: reject
                }).then(resolve, reject);
            });
            if (currentScan !== scanNumber)
            {
                return;
            }
            await worker.setParameters({tessedit_pageseg_mode: tesseract.PSM.SPARSE_TEXT});
            let result = readCandidates((await worker.recognize(image)).data.text);
            if (!result.length && currentScan === scanNumber)
            {
                await worker.setParameters({tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE,
                    tessedit_char_whitelist: "0123456789.,"});
                result = readCandidates((await worker.recognize(image)).data.text);
            }
            if (currentScan === scanNumber)
            {
                showCandidates(result);
            }
        }
        catch
        {
            if (currentScan === scanNumber)
            {
                message("odometer-status", "Das Foto konnte nicht gelesen werden. Versuche ein anderes Foto oder gib den Kilometerstand ein.", true);
            }
        }
        finally
        {
            if (currentScan === scanNumber)
            {
                input.disabled = takePhoto.disabled = false;
            }
            await worker?.terminate().catch(() => {});
        }
    }

    for (const button of document.querySelectorAll("[data-odometer-scan]"))
    {
        button.addEventListener("click", () =>
        {
            activeField = document.getElementById(button.dataset.odometerScan);
            document.getElementById("odometer-heading").textContent = button.dataset.odometerScan === "odometer-start"
                ? "Tacho scannen – Start" : "Tacho scannen – Ziel";
            dialog.showModal();
        });
    }
    takePhoto.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () =>
    {
        const file = fileInput.files[0];
        if (file)
        {
            scanPhoto(file);
        }
    });
    input.addEventListener("input", () =>
    {
        confirmButton.disabled = !input.value.trim();
        for (const choice of candidates.children)
        {
            choice.setAttribute("aria-pressed", "false");
        }
    });
    document.getElementById("odometer-review").addEventListener("submit", event =>
    {
        event.preventDefault();
        try
        {
            const value = readOdometer(input);
            if (value !== null)
            {
                activeField.value = formatOdometer(value);
                activeField.dispatchEvent(new Event("input", {bubbles: true}));
                dialog.close();
            }
        }
        catch (error)
        {
            message("odometer-status", error.message, true);
        }
    });
    document.getElementById("odometer-cancel").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () =>
    {
        scanNumber++;
        clearPhoto();
        candidates.hidden = true;
        candidates.replaceChildren();
        input.value = "";
        input.disabled = takePhoto.disabled = false;
        confirmButton.disabled = true;
        message("odometer-status", "");
    });
})();
