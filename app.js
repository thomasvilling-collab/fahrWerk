// fahrwerk-release: 15
"use strict";

const byId = id => document.getElementById(id);
const storageKey = "fahrwerk.fahrten.v1";
const updateDraftKey = "fahrwerk.update-draft.v1";
const transferFormat = "fahrWerk-Fahrten";
const form = byId("trip-form");
const primary = byId("trip-action");
const manual = byId("use-label");
const startLabel = byId("start-label");
const endLabel = byId("end-label");
const startKm = byId("odometer-start");
const endKm = byId("odometer-end");
const tachoscanButtons = document.querySelectorAll("[data-odometer-scan]");
const vehiclePlate = byId("vehicle-plate");
const month = byId("month");
const historyVehicle = byId("history-vehicle");
const correctionDialog = byId("correction-dialog");
const correctionForm = byId("correction-form");
const correctionPurposeSelect = byId("correction-purpose");
const correctionCustomPurpose = byId("correction-custom-purpose");
let correctionTripId;
let correctionGap;
const historyPageSize = 20;
let historyLimit = historyPageSize;
const purposeSelect = byId("purpose");
const customPurpose = byId("custom-purpose");
const updateFields = [startLabel, startKm, endLabel, endKm, vehiclePlate, month, historyVehicle, customPurpose];
const fixedPurposes = new Map([
    ["forest", "Waldarbeit"], ["grassland", "Grünlandarbeit"], ["work", "Fahrt zur Arbeit"]
]);
const receiver = byId("receiver");
const video = byId("camera");
const dateTime = new Intl.DateTimeFormat("de-DE", {dateStyle: "medium", timeStyle: "short"});
const decimal = new Intl.NumberFormat("de-DE", {maximumFractionDigits: 1});
let captureInProgress = false;
let cameraStream;
let cameraRequest = 0;
let state;
let stored;
let suggestedStart = "";

function message(id, text, error = false)
{
    const node = byId(id);
    node.classList.toggle("error", error);
    node.textContent = text;
}

function load()
{
    stored = localStorage.getItem(storageKey);
    const record = stored === null ? {trips: [], active: null} : JSON.parse(stored);
    if (!Array.isArray(record?.trips) || !(record.active === null || typeof record.active?.id === "string"))
    {
        throw new Error("Die gespeicherten Fahrten konnten nicht gelesen werden.");
    }
    return record;
}

function persist(next)
{
    if (localStorage.getItem(storageKey) !== stored)
    {
        throw new Error("Ein anderes FahrWerk-Fenster hat Fahrten geändert. Bitte öffne die App erneut.");
    }
    const serialized = JSON.stringify(next);
    localStorage.setItem(storageKey, serialized);
    stored = serialized;
    state = next;
}

function localMonth(date)
{
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
}

function showCustomPurpose()
{
    byId("custom-purpose-label").hidden = purposeSelect.value !== "custom";
}

function refreshPurposes()
{
    const saved = state.savedPurposes ?? [];
    const group = purposeSelect.querySelector("optgroup");
    const selected = purposeSelect.value;
    group.replaceChildren(...saved.map(label => new Option(label, "own:" + label)));
    group.hidden = saved.length === 0;
    purposeSelect.value = selected;
    if (!purposeSelect.value)
    {
        purposeSelect.value = "forest";
    }
}

function readPurpose(select, input)
{
    const value = select.value;
    if (fixedPurposes.has(value))
    {
        return {purpose: value, purposeLabel: undefined};
    }
    let label = (value === "custom" ? input.value : value.slice("own:".length)).trim();
    if (!label || label.length > 80)
    {
        input.focus();
        throw new Error("Bitte gib einen eigenen Fahrtzweck mit bis zu 80 Zeichen ein.");
    }
    const key = label.toLocaleLowerCase("de");
    for (const [purpose, title] of fixedPurposes)
    {
        if (title.toLocaleLowerCase("de") === key)
        {
            return {purpose, purposeLabel: undefined};
        }
    }
    label = state.savedPurposes?.find(name => name.toLocaleLowerCase("de") === key) ?? label;
    return {purpose: "custom", purposeLabel: label};
}

function savedPurposesWith(purpose)
{
    const savedPurposes = [...(state.savedPurposes ?? [])];
    if (purpose.purposeLabel && !savedPurposes.includes(purpose.purposeLabel))
    {
        savedPurposes.push(purpose.purposeLabel);
    }
    return savedPurposes;
}

function purposeTitle(trip)
{
    return fixedPurposes.get(trip.purpose) ?? trip.purposeLabel ?? "Fahrt";
}

function lastUsedTrip()
{
    return state.trips.find(trip => trip.id === state.lastTripId) ?? state.trips[0];
}

function selectPurpose(select, input, trip)
{
    select.value = trip ? (trip.purpose === "custom" ? "own:" + trip.purposeLabel : trip.purpose) : "forest";
    input.value = trip?.purposeLabel ?? "";
    if (!select.value)
        select.value = "custom";
}

function locationKey(label)
{
    return label.trim().replace(/\s+/g, " ").toLocaleLowerCase("de");
}

function knownLocations()
{
    const locations = new Map();
    const trips = [...state.trips].sort((a, b) => Date.parse(a.ended) - Date.parse(b.ended));
    for (const trip of trips)
    {
        for (const endpoint of [trip.start, trip.end])
        {
            if (endpoint.label.trim() && endpoint.gps)
                locations.set(locationKey(endpoint.label), endpoint);
        }
    }
    const start = state.active?.start;
    if (start?.label.trim() && start.gps)
        locations.set(locationKey(start.label), start);
    return locations;
}

function refreshLocations()
{
    const labels = [...knownLocations().values()].map(endpoint => endpoint.label);
    labels.sort((a, b) => a.localeCompare(b, "de"));
    byId("known-locations").replaceChildren(...labels.map(label => new Option(label, label)));
}

function selectedTrips()
{
    return state.trips.filter(trip =>
        (!month.value || localMonth(new Date(trip.started)) === month.value) &&
        (!historyVehicle.value || historyVehicle.value === historyPlateKey(trip)));
}

function historyPlateKey(trip)
{
    return plateKey(trip.vehiclePlate) || ":none";
}

function refreshHistoryVehicles()
{
    const selected = historyVehicle.value;
    const plates = new Map();
    for (const trip of state.trips)
    {
        const key = historyPlateKey(trip);
        if (!plates.has(key))
            plates.set(key, key === ":none" ? "Ohne Kennzeichen" : trip.vehiclePlate);
    }
    const options = [...plates].sort((a, b) => a[1].localeCompare(b[1], "de"));
    historyVehicle.replaceChildren(new Option("Alle Fahrzeuge", ""),
        ...options.map(([key, label]) => new Option(label, key)));
    historyVehicle.value = plates.has(selected) ? selected : "";
    historyVehicle.disabled = plates.size === 0;
}

function coordinates(position)
{
    return position ? position.lat.toFixed(5) + " / " + position.lon.toFixed(5) + " (±" +
        Math.round(position.accuracy) + " m)" : "manuell eingetragen";
}

function place(endpoint)
{
    return endpoint.label ? endpoint.label + (endpoint.gps ? " · " + coordinates(endpoint.gps) : "")
        : coordinates(endpoint.gps);
}

function formatOdometer(value)
{
    return decimal.format(value).replaceAll(".", "");
}

function plateKey(value)
{
    return (value ?? "").trim().toUpperCase().replace(/[\s-]/g, "");
}

function suggestStart()
{
    if (!state || state.active || (startKm.value && startKm.value !== suggestedStart))
    {
        return;
    }
    const key = plateKey(vehiclePlate.value);
    const last = state.trips.find(trip => plateKey(trip.vehiclePlate) === key &&
        Number.isFinite(trip.odometerEnd));
    suggestedStart = last ? formatOdometer(last.odometerEnd) : "";
    startKm.value = suggestedStart;
    byId("odometer-suggestion").hidden = !last;
}

function mileageGaps()
{
    const gaps = new Map();
    const previousByPlate = new Map();
    const trips = [...state.trips].sort((a, b) => Date.parse(a.started) - Date.parse(b.started) ||
        Date.parse(a.ended) - Date.parse(b.ended) || (a.odometerStart ?? 0) - (b.odometerStart ?? 0));
    for (const trip of trips)
    {
        const key = plateKey(trip.vehiclePlate);
        if (!key)
            continue;
        const previous = previousByPlate.get(key);
        if (previous && Date.parse(previous.ended) <= Date.parse(trip.started) &&
            Number.isFinite(previous.odometerEnd) && Number.isFinite(trip.odometerStart) &&
            trip.odometerStart > previous.odometerEnd)
        {
            gaps.set(trip.id, {
                started: previous.ended, ended: trip.started, vehiclePlate: trip.vehiclePlate,
                start: previous.end, end: trip.start,
                odometerStart: previous.odometerEnd, odometerEnd: trip.odometerStart
            });
        }
        if (!previous || Date.parse(trip.ended) >= Date.parse(previous.ended))
            previousByPlate.set(key, trip);
    }
    return gaps;
}

function appendGap(list, gap, followingTrip)
{
    const row = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = "Kilometerlücke · " + decimal.format(gap.odometerEnd - gap.odometerStart) + " km";
    const detail = document.createElement("span");
    detail.textContent = gap.vehiclePlate + " · " + decimal.format(gap.odometerStart) + " → " +
        decimal.format(gap.odometerEnd) + " km\n" + dateTime.format(new Date(gap.started)) + " – " +
        dateTime.format(new Date(gap.ended));
    const add = document.createElement("button");
    add.type = "button";
    add.className = "secondary trip-edit";
    add.textContent = "Als Fahrt nachtragen";
    add.addEventListener("click", () => openCorrection(gap, followingTrip));
    row.append(title, detail, add);
    list.append(row);
}

function showHistory()
{
    refreshHistoryVehicles();
    const records = selectedTrips();
    const gaps = mileageGaps();
    refreshLocations();
    const list = byId("trip-list");
    list.replaceChildren();
    let distance = 0;
    let known = 0;
    for (const trip of records.slice(0, historyLimit))
    {
        const row = document.createElement("li");
        row.dataset.trip = trip.id;
        const header = document.createElement("div");
        header.className = "trip-row-heading";
        const heading = document.createElement("strong");
        heading.textContent = purposeTitle(trip);
        header.append(heading);
        if (Number.isFinite(trip.odometerStart) && Number.isFinite(trip.odometerEnd))
        {
            const kilometers = document.createElement("span");
            kilometers.textContent = decimal.format(trip.odometerEnd - trip.odometerStart) + " km";
            header.append(kilometers);
        }
        const date = document.createElement("span");
        date.textContent = [dateTime.format(new Date(trip.started)), trip.vehiclePlate].filter(Boolean).join(" · ");
        const detail = document.createElement("span");
        detail.textContent = "Start: " + place(trip.start) + "\nZiel: " + place(trip.end);
        const odometers = document.createElement("span");
        const reading = value => Number.isFinite(value) ? decimal.format(value) + " km" : "offen";
        odometers.textContent = "Tacho Start: " + reading(trip.odometerStart) +
            " · Tacho Ziel: " + reading(trip.odometerEnd);
        row.append(header, date, detail, odometers);
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "secondary trip-edit";
        edit.textContent = "Korrigieren";
        edit.setAttribute("aria-label", "Fahrt vom " + date.textContent + " korrigieren");
        edit.addEventListener("click", () => openCorrection(trip));
        row.append(edit);
        if (trip.corrections?.length)
        {
            const history = document.createElement("details");
            const summary = document.createElement("summary");
            summary.textContent = "Korrekturverlauf";
            const entries = document.createElement("ul");
            for (const correction of [...trip.corrections].reverse())
            {
                const item = document.createElement("li");
                item.textContent = dateTime.format(new Date(correction.at)) + " · " + correction.summary;
                entries.append(item);
            }
            history.append(summary, entries);
            row.append(history);
        }
        list.append(row);
        const gap = gaps.get(trip.id);
        if (gap)
            appendGap(list, gap, trip);
    }
    for (const trip of records)
    {
        if (Number.isFinite(trip.odometerStart) && Number.isFinite(trip.odometerEnd))
        {
            distance += trip.odometerEnd - trip.odometerStart;
            known++;
        }
    }
    const count = records.length;
    message("history-status", count === 0 ? "In diesem Zeitraum sind keine Fahrten gespeichert."
        : count + (count === 1 ? " Fahrt" : " Fahrten") +
            (known ? " · " + decimal.format(distance) + " km erfasst" : "") +
            (count > historyLimit ? " · " + historyLimit + " angezeigt" : ""));
    byId("history-more").hidden = count <= historyLimit;
    byId("history-all").disabled = !month.value;
    byId("send-button").disabled = byId("json-export").disabled = count === 0;
}

function restoreForm()
{
    const trip = state.active;
    refreshPurposes();
    byId("entry-heading").textContent = trip ? "Laufende Fahrt" : "Neue Fahrt";
    primary.textContent = trip ? "Fahrt beenden" : "Fahrt starten";
    byId("end-fields").hidden = !trip;
    byId("discard").hidden = !trip;
    byId("start-position").hidden = !trip;
    byId("end-position").hidden = true;
    byId("start-position").textContent = trip ? "Start · " + dateTime.format(new Date(trip.started)) +
        " · " + coordinates(trip.start.gps) : "";
    suggestedStart = "";
    byId("odometer-suggestion").hidden = true;
    selectPurpose(purposeSelect, customPurpose, trip ?? lastUsedTrip());
    if (trip)
    {
        startLabel.value = trip.start.label;
        startKm.value = trip.odometerStart === null ? "" : formatOdometer(trip.odometerStart);
        vehiclePlate.value = trip.vehiclePlate ?? "";
    }
    else
    {
        vehiclePlate.value = lastUsedTrip()?.vehiclePlate ?? "";
        suggestStart();
    }
    manual.hidden = true;
    showCustomPurpose();
    showHistory();
}

function readOdometer(input)
{
    const value = input.value.trim().replace(",", ".");
    if (!value)
    {
        return null;
    }
    const number = Number(value);
    if (!/^\d{1,7}(?:\.\d)?$/.test(value) || number > 3000000)
    {
        input.focus();
        throw new Error("Bitte gib einen Kilometerstand mit höchstens einer Nachkommastelle ein.");
    }
    return number;
}

function geolocation()
{
    return new Promise((resolve, reject) =>
    {
        if (!navigator.geolocation)
        {
            reject(new Error("Standortzugriff ist hier nicht verfügbar."));
            return;
        }
        navigator.geolocation.getCurrentPosition(({coords}) =>
        {
            if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude) ||
                !Number.isFinite(coords.accuracy) || coords.accuracy > 100000)
            {
                reject(new Error("Das iPhone konnte keinen brauchbaren Standort bestimmen."));
                return;
            }
            resolve({lat: Number(coords.latitude.toFixed(6)), lon: Number(coords.longitude.toFixed(6)),
                accuracy: Math.round(coords.accuracy)});
        }, error =>
        {
            reject(new Error(error.code === 1 ? "Der Standortzugriff ist nicht erlaubt."
                : "Der Standort konnte gerade nicht bestimmt werden."));
        }, {enableHighAccuracy: true, maximumAge: 0, timeout: 8500});
    });
}

async function savePosition(withGps)
{
    if (captureInProgress || !state)
    {
        return;
    }
    const current = state.active;
    const timestamp = new Date().toISOString();
    const label = (current ? endLabel : startLabel).value.trim();
    const startText = startLabel.value.trim();
    const captureFields = withGps ? form.querySelectorAll("input:enabled, select:enabled") : [];
    captureInProgress = true;
    primary.disabled = manual.disabled = byId("discard").disabled = true;
    for (const button of tachoscanButtons)
    {
        button.disabled = true;
    }
    try
    {
        const purpose = readPurpose(purposeSelect, customPurpose);
        const plate = vehiclePlate.value.trim().replace(/\s+/g, " ").toUpperCase();
        if (plate.length > 20)
        {
            vehiclePlate.focus();
            throw new Error("Bitte gib ein Kennzeichen mit höchstens 20 Zeichen ein.");
        }
        const odometerStart = readOdometer(startKm);
        const odometerEnd = current ? readOdometer(endKm) : null;
        if (odometerStart !== null && odometerEnd !== null && odometerEnd < odometerStart)
        {
            endKm.focus();
            throw new Error("Der Kilometerstand am Ziel muss mindestens dem Startwert entsprechen.");
        }
        if (current && !current.start.gps && !startText)
        {
            startLabel.focus();
            throw new Error("Bitte den manuell erfassten Startort wieder eintragen.");
        }
        if (current && timestamp < current.started)
        {
            throw new Error("Die Endzeit liegt vor der Startzeit. Bitte die Uhrzeit des Geräts prüfen.");
        }
        let gps = null;
        if (withGps)
        {
            for (const field of captureFields)
            {
                field.disabled = true;
            }
            message("trip-status", "Standort wird ermittelt …");
            try
            {
                gps = await geolocation();
            }
            catch (error)
            {
                manual.hidden = false;
                throw new Error(error.message + " Versuche es erneut oder gib den Ort von Hand ein.");
            }
        }
        else if (!label)
        {
            (current ? endLabel : startLabel).focus();
            throw new Error("Bitte zuerst den Ort eintragen.");
        }
        const endpoint = {label, gps: gps ?? null};
        const savedPurposes = savedPurposesWith(purpose);
        if (current)
        {
            const trip = {...current, ...purpose, vehiclePlate: plate || undefined,
                end: endpoint, ended: timestamp, odometerStart, odometerEnd,
                start: {...current.start, label: startText}};
            persist({...state, savedPurposes, lastTripId: trip.id, active: null, trips: [trip, ...state.trips]});
            form.reset();
            message("trip-status", "Fahrt auf diesem Gerät gespeichert.");
        }
        else
        {
            const id = newTripId();
            persist({...state, savedPurposes, active: {id, ...purpose, vehiclePlate: plate || undefined,
                start: endpoint, started: timestamp, odometerStart}});
            message("trip-status", "Start gespeichert. Tippe am Ziel auf „Fahrt beenden“.");
        }
        restoreForm();
    }
    catch (error)
    {
        message("trip-status", error.message, true);
    }
    finally
    {
        captureInProgress = false;
        for (const field of captureFields)
        {
            field.disabled = false;
        }
        primary.disabled = manual.disabled = byId("discard").disabled = false;
        for (const button of tachoscanButtons)
        {
            button.disabled = false;
        }
    }
}

function transferFile()
{
    const trips = selectedTrips().map(({corrections, ...trip}) => trip);
    return JSON.stringify({format: transferFormat, version: 1, trips});
}

function showCorrectionCustomPurpose()
{
    byId("correction-custom-purpose-label").hidden = correctionPurposeSelect.value !== "custom";
}

function newTripId()
{
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),
        value => value.toString(16).padStart(2, "0")).join("");
}

function localDateTime(timestamp)
{
    const date = new Date(timestamp);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

function openCorrection(trip, followingTrip)
{
    correctionTripId = trip.id;
    correctionGap = followingTrip ? {trip, followingId: followingTrip.id} : null;
    correctionPurposeSelect.replaceChildren(...Array.from(purposeSelect.children, option => option.cloneNode(true)));
    selectPurpose(correctionPurposeSelect, correctionCustomPurpose, followingTrip ? lastUsedTrip() : trip);
    showCorrectionCustomPurpose();
    byId("correction-heading").textContent = followingTrip ? "Fahrt nachtragen" : "Fahrt korrigieren";
    byId("correction-save").textContent = followingTrip ? "Fahrt speichern" : "Korrektur speichern";
    byId("correction-date").hidden = Boolean(followingTrip);
    byId("correction-date").textContent = dateTime.format(new Date(trip.started));
    byId("gap-times").hidden = !followingTrip;
    for (const [field, timestamp] of [["gap-started", trip.started], ["gap-ended", trip.ended]])
    {
        const input = byId(field);
        input.disabled = !followingTrip;
        input.value = followingTrip ? localDateTime(timestamp) : "";
    }
    for (const field of ["correction-plate", "correction-start", "correction-end"])
        byId(field).readOnly = Boolean(followingTrip);
    byId("correction-plate").value = trip.vehiclePlate ?? "";
    byId("correction-start-label").value = trip.start.label;
    byId("correction-end-label").value = trip.end.label;
    byId("correction-start").value = Number.isFinite(trip.odometerStart) ? formatOdometer(trip.odometerStart) : "";
    byId("correction-end").value = Number.isFinite(trip.odometerEnd) ? formatOdometer(trip.odometerEnd) : "";
    message("correction-status", "");
    correctionDialog.showModal();
}

function readCorrectionLocation(input, endpoint, fieldName, locations)
{
    const label = input.value.trim();
    if (label.length > input.maxLength)
    {
        input.focus();
        throw new Error(fieldName + ": Bitte höchstens " + input.maxLength + " Zeichen eingeben.");
    }
    let gps = endpoint.gps ?? null;
    if (correctionGap)
    {
        const known = locations.get(locationKey(label))?.gps ?? null;
        gps = locationKey(label) === locationKey(endpoint.label) ? gps ?? known : known;
    }
    if (!label && !gps)
    {
        input.focus();
        throw new Error(fieldName + ": Bitte einen Ort eingeben, da keine GPS-Daten vorliegen.");
    }
    return {label, gps};
}

function saveGap(purpose, start, end)
{
    const {trip, followingId} = correctionGap;
    const current = mileageGaps().get(followingId);
    if (!current || JSON.stringify(current) !== JSON.stringify(trip))
        throw new Error("Die Kilometerlücke hat sich geändert. Bitte öffne sie erneut.");

    const readTime = (id, original) =>
    {
        const value = byId(id).value;
        return (value.length === 16 ? value + ":00" : value) === localDateTime(original)
            ? Date.parse(original) : Date.parse(value);
    };
    const started = readTime("gap-started", trip.started);
    const ended = readTime("gap-ended", trip.ended);
    if (!(started >= Date.parse(trip.started) && ended <= Date.parse(trip.ended) && ended >= started))
        throw new Error("Beginn und Ende müssen in der Kilometerlücke liegen.");

    const created = new Date().toISOString();
    const entry = {
        ...trip, ...purpose, id: newTripId(), start, end,
        started: new Date(started).toISOString(), ended: new Date(ended).toISOString(),
        corrections: [{at: created, summary: "Aus Kilometerlücke nachgetragen"}]
    };
    const trips = [...state.trips, entry].sort((a, b) =>
        Date.parse(b.started) - Date.parse(a.started) || Date.parse(b.ended) - Date.parse(a.ended));
    persist({...state, trips, savedPurposes: savedPurposesWith(purpose), lastTripId: entry.id});
    message("trip-status", "Fahrt aus Kilometerlücke gespeichert.");
}

function saveCorrection(event)
{
    event.preventDefault();
    try
    {
        const index = state.trips.findIndex(trip => trip.id === correctionTripId);
        if (index < 0 && !correctionGap)
        {
            throw new Error("Die Fahrt wurde nicht gefunden.");
        }
        const trip = correctionGap?.trip ?? state.trips[index];
        const purpose = readPurpose(correctionPurposeSelect, correctionCustomPurpose);
        const plate = byId("correction-plate").value.trim().replace(/\s+/g, " ").toUpperCase();
        if (plate.length > 20)
        {
            throw new Error("Bitte gib ein Kennzeichen mit höchstens 20 Zeichen ein.");
        }
        const locations = knownLocations();
        const start = readCorrectionLocation(byId("correction-start-label"), trip.start, "Startort", locations);
        const end = readCorrectionLocation(byId("correction-end-label"), trip.end, "Zielort", locations);
        if (correctionGap)
        {
            saveGap(purpose, start, end);
            refreshPurposes();
            if (!state.active)
            {
                selectPurpose(purposeSelect, customPurpose, purpose);
                vehiclePlate.value = lastUsedTrip().vehiclePlate ?? "";
                suggestStart();
            }
            showCustomPurpose();
            showHistory();
            correctionDialog.close();
            byId("history-heading").focus();
            return;
        }
        const odometerStart = readOdometer(byId("correction-start"));
        const odometerEnd = readOdometer(byId("correction-end"));
        if (odometerStart !== null && odometerEnd !== null && odometerEnd < odometerStart)
        {
            byId("correction-end").focus();
            throw new Error("Der Kilometerstand am Ziel muss mindestens dem Startwert entsprechen.");
        }
        const changes = [
            ["Fahrtzweck", purposeTitle(trip), purposeTitle(purpose)],
            ["Kennzeichen", trip.vehiclePlate ?? "", plate],
            ["Startort", trip.start.label, start.label],
            ["Zielort", trip.end.label, end.label],
            ["Tacho Start", trip.odometerStart ?? null, odometerStart],
            ["Tacho Ziel", trip.odometerEnd ?? null, odometerEnd]
        ].filter(([, before, after]) => before !== after);
        if (changes.length)
        {
            const displayValue = value => typeof value === "number" ? decimal.format(value) + " km" : value || "leer";
            const summary = changes.map(([field, before, after]) =>
                field + " " + displayValue(before) + " → " + displayValue(after)).join(" · ");
            const corrections = [...(trip.corrections ?? []), {at: new Date().toISOString(), summary}];
            const trips = [...state.trips];
            const updatedPurpose = purposeTitle(trip) === purposeTitle(purpose) ? {} : purpose;
            trips[index] = {
                ...trip, ...updatedPurpose, vehiclePlate: plate || undefined,
                start, end,
                odometerStart, odometerEnd, corrections
            };
            persist({...state, trips, savedPurposes: savedPurposesWith(updatedPurpose)});
            refreshPurposes();
            showHistory();
            suggestStart();
        }
        correctionDialog.close();
        byId("history-heading").focus();
    }
    catch (error)
    {
        message("correction-status", error.message, true);
    }
}

function backupTrips(text)
{
    const data = JSON.parse(text);
    if (data?.format !== transferFormat || data.version !== 1 || !Array.isArray(data.trips))
        throw new Error("Bitte eine FahrWerk-JSON-Sicherung auswählen.");

    const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));
    const validOdometer = value => value == null || (Number.isFinite(value) && value >= 0 && value <= 3000000 &&
        Math.abs(value * 10 - Math.round(value * 10)) < 1e-7);
    const validEndpoint = value => value && typeof value.label === "string" && value.label.length <= 120 &&
        (value.gps == null ? Boolean(value.label.trim()) : Number.isFinite(value.gps.lat) &&
            Math.abs(value.gps.lat) <= 90 && Number.isFinite(value.gps.lon) && Math.abs(value.gps.lon) <= 180 &&
            Number.isFinite(value.gps.accuracy) && value.gps.accuracy >= 0);
    for (const trip of data.trips)
    {
        if (typeof trip?.id !== "string" || !trip.id || trip.id.length > 80 ||
            !validDate(trip.started) || !validDate(trip.ended) || Date.parse(trip.ended) < Date.parse(trip.started) ||
            !validEndpoint(trip.start) || !validEndpoint(trip.end) ||
            (trip.vehiclePlate != null && (typeof trip.vehiclePlate !== "string" || trip.vehiclePlate.length > 20)) ||
            !(fixedPurposes.has(trip.purpose) || (trip.purpose === "custom" && typeof trip.purposeLabel === "string" &&
                trip.purposeLabel.trim() && trip.purposeLabel.length <= 80)) ||
            !validOdometer(trip.odometerStart) || !validOdometer(trip.odometerEnd) ||
            (trip.odometerStart != null && trip.odometerEnd != null && trip.odometerEnd < trip.odometerStart) ||
            (trip.corrections !== undefined && (!Array.isArray(trip.corrections) || trip.corrections.some(item =>
                !validDate(item?.at) || typeof item.summary !== "string" || item.summary.length > 1000))))
            throw new Error("Die Sicherung enthält ungültige Fahrtdaten. Es wurden keine Fahrten übernommen.");
    }
    return data.trips;
}

function restoreBackup(records)
{
    const byTripId = new Map(state.trips.map(trip => [trip.id, trip]));
    let added = 0;
    let updated = 0;
    for (const trip of records)
    {
        if (trip.id === state.active?.id)
        {
            continue;
        }
        const prior = byTripId.get(trip.id);
        if (!prior)
        {
            byTripId.set(trip.id, trip);
            added++;
            continue;
        }
        const fields = entry => ({
            Beginn: entry.started, Ende: entry.ended, Fahrtzweck: purposeTitle(entry),
            Kennzeichen: entry.vehiclePlate || "", Startort: place(entry.start), Zielort: place(entry.end),
            "Tacho Start": entry.odometerStart ?? "", "Tacho Ziel": entry.odometerEnd ?? ""
        });
        const before = fields(prior);
        const after = fields(trip);
        const differences = Object.keys(after).filter(key => before[key] !== after[key])
            .map(key => key + ": " + before[key] + " → " + after[key]);
        for (const [key, title] of [["start", "Start-GPS"], ["end", "Ziel-GPS"]])
        {
            for (const field of ["lat", "lon", "accuracy"])
            {
                if (prior[key].gps?.[field] !== trip[key].gps?.[field])
                {
                    differences.push(title + " " + field + ": " + (prior[key].gps?.[field] ?? "–") + " → " + (trip[key].gps?.[field] ?? "–"));
                }
            }
        }
        const history = [...(prior.corrections ?? [])];
        for (const item of trip.corrections ?? [])
        {
            if (!history.some(old => old.at === item.at && old.summary === item.summary))
            {
                history.push(item);
            }
        }
        if (history.length > (prior.corrections?.length ?? 0))
        {
            differences.push("Zusätzliche Einträge im Korrekturverlauf");
        }
        if (differences.length && confirm("Fahrt vom " + dateTime.format(new Date(trip.started)) +
            " aus der Datei übernehmen?\n\n" + differences.join("\n")))
        {
            byTripId.set(trip.id, {...trip, corrections: history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))});
            updated++;
        }
    }
    if (added || updated)
    {
        const trips = [...byTripId.values()].sort((a,b) => Date.parse(b.started) - Date.parse(a.started));
        const savedPurposes = [...new Set([...(state.savedPurposes ?? []),
            ...trips.filter(trip => trip.purpose === "custom").map(trip => trip.purposeLabel)])];
        persist({...state, trips, savedPurposes});
        refreshPurposes();
        showHistory();
        suggestStart();
    }
    return {added, updated, existing: records.length - added - updated};
}

function pairingUrl(value)
{
    try
    {
        const url = new URL(value.trim());
        const ip = url.hostname.split(".").map(Number);
        const local = ip.length === 4 && ip.every(part => Number.isInteger(part) && part >= 0 && part <= 255) &&
            (ip[0] === 10 || (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31) ||
             (ip[0] === 192 && ip[1] === 168));
        if (local && url.protocol === "http:" && url.port && url.pathname === "/fahrten" &&
            !url.username && !url.password && !url.hash && [...url.searchParams.keys()].length === 1 &&
            /^[a-f0-9]{16}$/i.test(url.searchParams.get("code") ?? ""))
        {
            return url;
        }
    }
    catch (error)
    {
        // A pasted address is optional until the transfer is started.
    }
    return null;
}

function stopCamera()
{
    cameraRequest++;
    cameraStream?.getTracks().forEach(track => track.stop());
    cameraStream = undefined;
    video.srcObject = null;
    byId("camera-panel").hidden = true;
}

async function scan()
{
    stopCamera();
    const request = cameraRequest;
    byId("camera-panel").hidden = false;
    message("send-status", "Richte die Kamera auf den QR-Code in BelegWerk.");
    try
    {
        const stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal: "environment"}},
            audio: false});
        if (request !== cameraRequest)
        {
            stream.getTracks().forEach(track => track.stop());
            return;
        }
        cameraStream = stream;
        video.srcObject = cameraStream;
        await video.play();
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", {willReadFrequently: true});
        const frame = () =>
        {
            if (request !== cameraRequest)
            {
                return;
            }
            if (video.videoWidth > 0)
            {
                canvas.width = Math.min(640, video.videoWidth);
                canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const result = jsQR(data.data, canvas.width, canvas.height);
                const address = result && pairingUrl(result.data);
                if (address)
                {
                    receiver.value = address.href;
                    stopCamera();
                    message("send-status", "BelegWerk erkannt. Wähle „Fahrten per WLAN senden“.");
                    return;
                }
            }
            setTimeout(frame, 180);
        };
        frame();
    }
    catch (error)
    {
        if (request === cameraRequest)
        {
            stopCamera();
            message("send-status", "Die Kamera konnte nicht geöffnet werden. Du kannst die WLAN-Adresse einfügen.", true);
        }
    }
}

function restoreUpdateDraft()
{
    try
    {
        const draft = JSON.parse(sessionStorage.getItem(updateDraftKey));
        sessionStorage.removeItem(updateDraftKey);
        if (draft && draft.activeId === (state.active?.id ?? null))
        {
            form.elements.purpose.value = draft.purpose;
            for (const field of updateFields)
            {
                field.value = draft.fields[field.id] ?? field.value;
            }
            if (startKm.value !== suggestedStart)
            {
                suggestedStart = "";
                byId("odometer-suggestion").hidden = true;
            }
            showCustomPurpose();
            showHistory();
        }
    }
    catch
    {
        // The mileage log itself is stored separately.
    }
}

function workerRelease(worker)
{
    return new Promise(resolve =>
    {
        const channel = new MessageChannel();
        const finish = release =>
        {
            clearTimeout(timer);
            channel.port1.close();
            resolve(release);
        };
        const timer = setTimeout(() => finish(null), 2000);
        channel.port1.onmessage = event => finish(event.data);
        try
        {
            worker.postMessage("release", [channel.port2]);
        }
        catch
        {
            finish(null);
            channel.port2.close();
        }
    });
}

function installationFinished(worker)
{
    return new Promise(resolve =>
    {
        const finish = () =>
        {
            clearTimeout(timer);
            worker.removeEventListener("statechange", check);
            resolve();
        };
        const check = () =>
        {
            if (["installed", "activating", "activated", "redundant"].includes(worker.state))
            {
                finish();
            }
        };
        const timer = setTimeout(finish, 20000);
        worker.addEventListener("statechange", check);
        check();
    });
}

function initOffline()
{
    const status = byId("offline-status");
    if (!("serviceWorker" in navigator))
    {
        status.textContent = "Offline-Start hier nicht verfügbar";
        return;
    }
    const serviceWorker = navigator.serviceWorker;
    const manualUpdate = byId("check-update");
    const installUpdate = byId("apply-update");
    const releaseMarker = 'meta[name="fahrwerk-release"]';
    const current = Number(document.querySelector(releaseMarker).content);
    let applyingUpdate = false;
    serviceWorker.addEventListener("controllerchange", () =>
    {
        if (applyingUpdate)
        {
            location.reload();
        }
        else
        {
            status.textContent = "Offline bereit";
        }
    });
    serviceWorker.register("service-worker.js", {updateViaCache: "none"}).then(registration =>
    {
        async function showUpdate()
        {
            const candidate = registration.waiting || registration.active;
            const release = candidate && await workerRelease(candidate);
            if (candidate === (registration.waiting || registration.active))
            {
                installUpdate.hidden = !Number.isSafeInteger(release) || release <= current;
            }
        }

        async function watchInstallation()
        {
            if (registration.installing)
            {
                await installationFinished(registration.installing);
                await showUpdate();
            }
        }

        function lookForUpdate()
        {
            if (document.visibilityState === "visible" && navigator.onLine)
            {
                registration.update().catch(() => {});
            }
        }

        async function update(event)
        {
            const checkServer = event.currentTarget === manualUpdate;
            manualUpdate.disabled = installUpdate.disabled = true;
            message("update-status", checkServer ? "Suche nach einer neuen Version …" : "Update wird übernommen …");
            try
            {
                let latest;
                if (checkServer)
                {
                    const address = new URL("index.html", registration.scope);
                    address.searchParams.set("update-check", Date.now());
                    const response = await fetch(address, {cache: "no-store"});
                    if (!response.ok)
                    {
                        throw new Error("Der veröffentlichte Stand ist gerade nicht erreichbar.");
                    }
                    const html = new DOMParser().parseFromString(await response.text(), "text/html");
                    latest = Number(html.querySelector(releaseMarker)?.content);
                    if (!Number.isSafeInteger(latest) || latest < current)
                    {
                        throw new Error("Der Server liefert noch einen älteren oder unvollständigen Stand.");
                    }
                    if (latest === current)
                    {
                        message("update-status", "Version " + byId("app-version").textContent + " ist aktuell.");
                        return;
                    }
                    if (!registration.installing)
                    {
                        await registration.update();
                    }
                    if (registration.installing)
                    {
                        await installationFinished(registration.installing);
                    }
                }
                const candidate = registration.waiting || registration.active;
                const release = candidate && await workerRelease(candidate);
                if (!Number.isSafeInteger(release) || release <= current || (checkServer && release !== latest))
                {
                    throw new Error("Die neue Version ist noch nicht vollständig verfügbar.");
                }
                if (captureInProgress || byId("odometer-dialog").open || correctionDialog.open)
                {
                    throw new Error("Bitte schließe die Standortermittlung oder den Tacho-Scan vor dem Update ab.");
                }
                try
                {
                    sessionStorage.setItem(updateDraftKey, JSON.stringify({
                        activeId: state?.active?.id ?? null, purpose: form.elements.purpose.value,
                        fields: Object.fromEntries(updateFields.map(field => [field.id, field.value]))
                    }));
                }
                catch
                {
                    throw new Error("Die aktuellen Eingaben konnten für das Update nicht zwischengespeichert werden.");
                }
                message("update-status", "Die neue Version wird geöffnet …");
                applyingUpdate = true;
                stopCamera();
                if (candidate === serviceWorker.controller)
                {
                    location.reload();
                    return;
                }
                candidate.postMessage({activate: release});
                await new Promise(resolve => setTimeout(resolve, 6000));
                message("update-status", "Das Update wurde geladen. Öffne FahrWerk erneut, um es zu starten.");
            }
            catch (error)
            {
                message("update-status", error instanceof TypeError ? "Update derzeit nicht erreichbar." : error.message, true);
            }
            finally
            {
                applyingUpdate = false;
                manualUpdate.disabled = installUpdate.disabled = false;
            }
        }

        manualUpdate.hidden = false;
        manualUpdate.addEventListener("click", update);
        installUpdate.addEventListener("click", update);
        registration.addEventListener("updatefound", watchInstallation);
        serviceWorker.addEventListener("controllerchange", showUpdate);
        document.addEventListener("visibilitychange", lookForUpdate);
        window.addEventListener("online", lookForUpdate);
        watchInstallation();
        showUpdate();
        lookForUpdate();
        if (serviceWorker.controller)
        {
            status.textContent = "Offline bereit";
        }
    }).catch(() =>
    {
        status.textContent = "Offline-Start noch nicht eingerichtet";
    });
}

try
{
    state = load();
    month.value = localMonth(new Date());
    restoreForm();
    restoreUpdateDraft();
}
catch (error)
{
    primary.disabled = byId("send-button").disabled = byId("json-export").disabled = true;
    message("trip-status", "Der Gerätespeicher ist nicht verfügbar oder die gespeicherten Fahrten konnten nicht gelesen werden.", true);
}

purposeSelect.addEventListener("change", showCustomPurpose);
vehiclePlate.addEventListener("input", suggestStart);
startKm.addEventListener("input", () =>
{
    if (startKm.value !== suggestedStart)
    {
        suggestedStart = "";
        byId("odometer-suggestion").hidden = true;
    }
});
form.addEventListener("submit", event =>
{
    event.preventDefault();
    savePosition(true);
});
manual.addEventListener("click", () => savePosition(false));
byId("discard").addEventListener("click", () =>
{
    if (!state?.active || !confirm("Die laufende Fahrt verwerfen?"))
    {
        return;
    }
    try
    {
        persist({...state, active: null});
        form.reset();
        restoreForm();
        message("trip-status", "Laufende Fahrt verworfen.");
    }
    catch (error)
    {
        message("trip-status", error.message, true);
    }
});
byId("history-all").addEventListener("click", () =>
{
    month.value = "";
    month.dispatchEvent(new Event("change"));
    month.focus();
});
byId("history-more").addEventListener("click", () =>
{
    const firstNewRow = historyLimit;
    historyLimit += historyPageSize;
    showHistory();
    const row = byId("trip-list").querySelectorAll("[data-trip]")[firstNewRow];
    if (row)
    {
        row.tabIndex = -1;
        row.focus();
    }
});
function refreshHistoryFilter()
{
    historyLimit = historyPageSize;
    if (state)
    {
        showHistory();
    }
}
month.addEventListener("change", refreshHistoryFilter);
historyVehicle.addEventListener("change", refreshHistoryFilter);
correctionPurposeSelect.addEventListener("change", showCorrectionCustomPurpose);
correctionForm.addEventListener("submit", saveCorrection);
byId("correction-cancel").addEventListener("click", () => correctionDialog.close());
const backupFile = byId("json-restore-file");
byId("json-restore").addEventListener("click", () => backupFile.click());
backupFile.addEventListener("change", async () =>
{
    const file = backupFile.files[0];
    backupFile.value = "";
    if (!file || !state)
        return;
    try
    {
        if (file.size > 10 * 1024 * 1024)
            throw new Error("Die JSON-Datei darf höchstens 10 MB groß sein.");
        const {added, updated, existing} = restoreBackup(backupTrips(await file.text()));
        message("send-status", added + " neu · " + updated + " aktualisiert · " + existing + " beibehalten");
    }
    catch (error)
    {
        message("send-status", error instanceof SyntaxError ? "Die Datei enthält kein gültiges JSON." : error.message, true);
    }
});
byId("camera-start").addEventListener("click", scan);
byId("camera-stop").addEventListener("click", stopCamera);
window.addEventListener("pagehide", stopCamera);
byId("send-button").addEventListener("click", () =>
{
    const url = pairingUrl(receiver.value);
    if (!url)
    {
        receiver.focus();
        message("send-status", "Bitte einen gültigen QR-Code oder die WLAN-Adresse aus BelegWerk verwenden.", true);
        return;
    }
    const data = transferFile();
    if (new TextEncoder().encode(data).length > 16000)
    {
        message("send-status", "Die Auswahl ist für eine WLAN-Übertragung zu groß. Wähle einen kleineren Zeitraum oder speichere JSON.", true);
        return;
    }
    url.hash = new URLSearchParams({meldung: data}).toString();
    const link = document.createElement("a");
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.append(link);
    link.click();
    link.remove();
    message("send-status", "BelegWerk bestätigt den Empfang auf der geöffneten Seite. Die Fahrten bleiben auf diesem Gerät gespeichert.");
});
byId("json-export").addEventListener("click", () =>
{
    downloadBackup(selectedTrips(), month.value || "Auswahl");
});
byId("json-backup").addEventListener("click", () =>
{
    if (state)
        downloadBackup(state.trips, "alle-Fahrten");
});

function downloadBackup(trips, suffix)
{
    const data = JSON.stringify({format: transferFormat, version: 1, trips});
    const url = URL.createObjectURL(new Blob([data], {type: "application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "FahrWerk-" + suffix + ".json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
initOffline();
