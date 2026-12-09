/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import ICAL from "resource:///modules/calendar/Ical.sys.mjs";

const lazy = {};
ChromeUtils.defineLazyGetter(lazy, "log", () => {
  return console.createInstance({
    logModule: "calendar",
    maxLogLevel: "Warn",
    maxLogLevelPref: "calendar.loglevel",
  });
});

ChromeUtils.defineESModuleGetters(lazy, {
  CalDateTime: "resource:///modules/CalDateTime.sys.mjs",
  CalDuration: "resource:///modules/CalDuration.sys.mjs",
  CalTimezone: "resource:///modules/CalTimezone.sys.mjs",
  CalTimezoneService: "resource:///modules/CalTimezoneService.sys.mjs",
});

/**
 * Make dates in the component use our own definition for any TZID we know,
 * instead of an embedded VTIMEZONE with the same TZID, which may be wrong.
 *
 * @param {ICAL.Component} comp - The freshly parsed root component.
 * @returns {ICAL.Component} The same component.
 */
function preferOwnTimezones(comp) {
  if (!comp._timezoneCache) {
    return comp;
  }
  for (const vtimezone of comp.getAllSubcomponents("vtimezone")) {
    const tzid = vtimezone.getFirstPropertyValue("tzid");
    const ownTz = tzid && lazy.CalTimezoneService.getTimezone(tzid);
    if (ownTz) {
      comp._timezoneCache.set(tzid, ownTz.wrappedJSObject.innerObject);
    }
  }
  return comp;
}

/** @implements {calIIcalProperty} */
export class CalIcalProperty {
  QueryInterface = ChromeUtils.generateQI(["calIIcalProperty"]);
  classID = Components.ID("{423ac3f0-f612-48b3-953f-47f7f8fd705b}");

  constructor(innerObject) {
    this.innerObject = innerObject || new ICAL.Property();
    this.wrappedJSObject = this;
  }

  get icalString() {
    return this.innerObject.toICALString() + ICAL.newLineChar;
  }
  get icalProperty() {
    return this.innerObject;
  }
  set icalProperty(val) {
    this.innerObject = val;
  }

  get parent() {
    return this.innerObject.parent;
  }
  toString() {
    return this.innerObject.toICAL();
  }

  get value() {
    // Unescaped value for properties of TEXT, escaped otherwise.
    if (this.innerObject.type == "text") {
      return this.innerObject.getValues().join(",");
    }
    return this.valueAsIcalString;
  }
  set value(val) {
    // Unescaped value for properties of TEXT, escaped otherwise.
    if (this.innerObject.type == "text") {
      this.innerObject.setValue(val);
      return;
    }
    this.valueAsIcalString = val;
  }

  get valueAsIcalString() {
    const propertyStr = this.innerObject.toICALString();
    if (propertyStr.match(/:/g).length == 1) {
      // For property containing only one colon, e.g. `GEO:latitude;longitude`,
      // the left hand side must be the property name, the right hand side must
      // be property value.
      return propertyStr.slice(propertyStr.indexOf(":") + 1);
    }
    // For property containing many or no colons, retrieve the property value
    // according to its type. An example is
    // `ATTENDEE;MEMBER="mailto:foo@example.com": mailto:bar@example.com`
    const type = this.innerObject.type;
    return this.innerObject
      .getValues()
      .map(val => {
        if (type == "text") {
          return ICAL.stringify.value(val, type, ICAL.design.icalendar);
        } else if (typeof val == "number" || typeof val == "string") {
          return val;
        } else if ("toICALString" in val) {
          return val.toICALString();
        }
        return val.toString();
      })
      .join(",");
  }
  set valueAsIcalString(val) {
    const mockLine = this.propertyName + ":" + val;
    const prop = ICAL.Property.fromString(mockLine, ICAL.design.icalendar);

    if (this.innerObject.isMultiValue) {
      this.innerObject.setValues(prop.getValues());
    } else {
      this.innerObject.setValue(prop.getFirstValue());
    }
  }

  get valueAsDatetime() {
    const val = this.innerObject.getFirstValue();
    const isIcalTime =
      val && typeof val == "object" && "icalclass" in val && val.icalclass == "icaltime";
    return isIcalTime ? new lazy.CalDateTime(val) : null;
  }
  set valueAsDatetime(val) {
    val = val?.wrappedJSObject.innerObject;
    if (
      val &&
      val.zone &&
      val.zone != ICAL.Timezone.utcTimezone &&
      val.zone != ICAL.Timezone.localTimezone
    ) {
      this.innerObject.setParameter("TZID", val.zone.tzid);
      if (this.parent) {
        const tzref = new lazy.CalTimezone(val.zone);
        this.parent.addTimezoneReference(tzref);
      }
    } else {
      this.innerObject.removeParameter("TZID");
    }
    this.innerObject.setValue(val);
  }

  get propertyName() {
    return this.innerObject.name.toUpperCase();
  }

  getParameter(name) {
    // Unfortunately getting the "VALUE" parameter won't work, since in
    // jCal it has been translated to the value type id.
    if (name == "VALUE") {
      const defaultType = this.innerObject.getDefaultType();
      if (this.innerObject.type != defaultType) {
        // Default type doesn't match object type, so we have a VALUE
        // parameter
        return this.innerObject.type.toUpperCase();
      }
    }

    return this.innerObject.getParameter(name.toLowerCase());
  }
  setParameter(name, value) {
    if (name != "VALUE") {
      const paramName = name.toLowerCase();

      if (paramName == "feature" && typeof value == "string") {
        value = value.split(",");
      }

      this.innerObject.setParameter(paramName, value);

      return;
    }

    if (!/^[A-Za-z0-9-]+$/.test(value)) {
      lazy.log.warn(`Ignoring invalid VALUE parameter for ${this.propertyName}`);

      return;
    }

    // ICAL.js clears the values when it changes the type. Save them before the reset.
    const oldType = this.innerObject.type;
    const newType = value.toLowerCase();
    const designSet = this.innerObject._designSet;
    const wasMultiValue = this.innerObject.isMultiValue;
    let oldValues;
    let newValues;

    if (wasMultiValue) {
      oldValues = this.innerObject.getValues();
    } else {
      const oldValue = this.innerObject.getFirstValue();
      oldValues = oldValue == null ? [] : [oldValue];
    }

    this.innerObject.resetType(newType);

    try {
      newValues = oldValues.map(oldValue => {
        // Keep Boolean values so ICAL.js can serialize false as FALSE.
        const valueToSerialize = typeof oldValue == "object" ? oldValue.toString() : oldValue;
        const icalValue = String(ICAL.stringify.value(valueToSerialize, oldType, designSet));

        return ICAL.parse._parseValue(icalValue, newType, designSet);
      });
    } catch {
      // Leave the property empty if a value cannot be converted.
      return;
    }

    if (!newValues.length) {
      return;
    }

    if (wasMultiValue && this.innerObject.isMultiValue) {
      this.innerObject.setValues(newValues);

      return;
    }

    // Joining a single Boolean false would turn it into a non-empty string.
    this.innerObject.setValue(newValues.length == 1 ? newValues[0] : newValues.join(","));
  }
  removeParameter(name) {
    if (name != "VALUE") {
      this.innerObject.removeParameter(name.toLowerCase());

      return;
    }

    // ICAL.js stores VALUE as a type and supplies the default for custom properties.
    const defaultType = this.innerObject.getDefaultType();

    if (this.innerObject.type != defaultType) {
      this.setParameter("VALUE", defaultType);
    }
  }

  clearXParameters() {
    lazy.log.warn(
      "calIICSService::clearXParameters is no longer implemented, please use removeParameter"
    );
  }

  paramIterator = null;
  getFirstParameterName() {
    const innerObject = this.innerObject;
    this.paramIterator = (function* () {
      const defaultType = innerObject.getDefaultType();
      if (defaultType != innerObject.type) {
        yield "VALUE";
      }

      const paramNames = Object.keys(innerObject.jCal[1] || {});
      for (const name of paramNames) {
        yield name.toUpperCase();
      }
    })();
    return this.getNextParameterName();
  }

  getNextParameterName() {
    if (this.paramIterator) {
      const next = this.paramIterator.next();
      if (next.done) {
        this.paramIterator = null;
      }

      return next.value;
    }
    return this.getFirstParameterName();
  }
}

/** @implements {calIcalComponent} */
export class calIcalComponent {
  QueryInterface = ChromeUtils.generateQI(["calIIcalComponent"]);
  classID = Components.ID("{51ac96fd-1279-4439-a85b-6947b37f4cea}");

  constructor(innerObject) {
    this.innerObject = innerObject || new ICAL.Component();
    this.wrappedJSObject = this;
    this.mReferencedZones = new Map();
  }

  clone() {
    return new calIcalComponent(new ICAL.Component(this.innerObject.toJSON()));
  }

  get parent() {
    return this.innerObject.parent ? new calIcalComponent(this.innerObject.parent) : null;
  }

  get icalTimezone() {
    return this.innerObject.name == "vtimezone" ? this.innerObject : null;
  }
  get icalComponent() {
    return this.innerObject;
  }
  set icalComponent(val) {
    this.innerObject = val;
  }

  componentIterator = null;
  getFirstSubcomponent(kind) {
    if (kind == "ANY") {
      kind = null;
    } else if (kind) {
      kind = kind.toLowerCase();
    }
    const innerObject = this.innerObject;
    this.componentIterator = (function* () {
      const comps = innerObject.getAllSubcomponents(kind);
      if (comps) {
        for (const comp of comps) {
          yield new calIcalComponent(comp);
        }
      }
    })();
    return this.getNextSubcomponent(kind);
  }
  getNextSubcomponent(kind) {
    if (this.componentIterator) {
      const next = this.componentIterator.next();
      if (next.done) {
        this.componentIterator = null;
      }

      return next.value;
    }
    return this.getFirstSubcomponent(kind);
  }

  get componentType() {
    return this.innerObject.name.toUpperCase();
  }

  get uid() {
    return this.innerObject.getFirstPropertyValue("uid");
  }
  set uid(val) {
    this.innerObject.updatePropertyWithValue("uid", val);
  }

  get prodid() {
    return this.innerObject.getFirstPropertyValue("prodid");
  }
  set prodid(val) {
    this.innerObject.updatePropertyWithValue("prodid", val);
  }

  get version() {
    return this.innerObject.getFirstPropertyValue("version");
  }
  set version(val) {
    this.innerObject.updatePropertyWithValue("version", val);
  }

  get method() {
    return this.innerObject.getFirstPropertyValue("method");
  }
  set method(val) {
    this.innerObject.updatePropertyWithValue("method", val);
  }

  get status() {
    return this.innerObject.getFirstPropertyValue("status");
  }
  set status(val) {
    this.innerObject.updatePropertyWithValue("status", val);
  }

  get summary() {
    return this.innerObject.getFirstPropertyValue("summary");
  }
  set summary(val) {
    this.innerObject.updatePropertyWithValue("summary", val);
  }

  get description() {
    return this.innerObject.getFirstPropertyValue("description");
  }
  set description(val) {
    this.innerObject.updatePropertyWithValue("description", val);
  }

  get location() {
    return this.innerObject.getFirstPropertyValue("location");
  }
  set location(val) {
    this.innerObject.updatePropertyWithValue("location", val);
  }

  get categories() {
    return this.innerObject.getFirstPropertyValue("categories");
  }
  set categories(val) {
    this.innerObject.updatePropertyWithValue("categories", val);
  }

  get URL() {
    return this.innerObject.getFirstPropertyValue("url");
  }
  set URL(val) {
    this.innerObject.updatePropertyWithValue("url", val);
  }

  get priority() {
    // If there is no value for this integer property, then we must return
    // the designated INVALID_VALUE.
    const prop = this.innerObject.getFirstProperty("priority");
    const val = prop ? prop.getFirstValue() : null;
    return val === null ? Ci.calIIcalComponent.INVALID_VALUE : val;
  }
  set priority(val) {
    this.innerObject.updatePropertyWithValue("priority", val);
  }

  _setTimeAttr(propName, val) {
    const prop = this.innerObject.updatePropertyWithValue(propName, val);
    if (
      val &&
      val.zone &&
      val.zone != ICAL.Timezone.utcTimezone &&
      val.zone != ICAL.Timezone.localTimezone
    ) {
      prop.setParameter("TZID", val.zone.tzid);
      this.addTimezoneReference(new lazy.CalTimezone(val.zone));
    } else {
      prop.removeParameter("TZID");
    }
  }

  get startTime() {
    const val = this.innerObject.getFirstPropertyValue("dtstart");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set startTime(val) {
    this._setTimeAttr("dtstart", val.wrappedJSObject.innerObject);
  }

  get endTime() {
    const val = this.innerObject.getFirstPropertyValue("dtend");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set endTime(val) {
    this._setTimeAttr("dtend", val.wrappedJSObject.innerObject);
  }

  get duration() {
    const val = this.innerObject.getFirstPropertyValue("duration");
    return val ? new lazy.CalDuration(val) : null;
  }

  get dueTime() {
    const val = this.innerObject.getFirstPropertyValue("due");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set dueTime(val) {
    this._setTimeAttr("due", val.wrappedJSObject.innerObject);
  }

  get stampTime() {
    const val = this.innerObject.getFirstPropertyValue("dtstamp");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set stampTime(val) {
    this._setTimeAttr("dtstamp", val.wrappedJSObject.innerObject);
  }

  get createdTime() {
    const val = this.innerObject.getFirstPropertyValue("created");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set createdTime(val) {
    this._setTimeAttr("created", val.wrappedJSObject.innerObject);
  }

  get completedTime() {
    const val = this.innerObject.getFirstPropertyValue("completed");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set completedTime(val) {
    this._setTimeAttr("completed", val.wrappedJSObject.innerObject);
  }

  get lastModified() {
    const val = this.innerObject.getFirstPropertyValue("last-modified");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set lastModified(val) {
    this._setTimeAttr("last-modified", val.wrappedJSObject.innerObject);
  }

  get recurrenceId() {
    const val = this.innerObject.getFirstPropertyValue("recurrence-id");
    return val ? new lazy.CalDateTime(val) : null;
  }
  set recurrenceId(val) {
    this._setTimeAttr("recurrence-id", val.wrappedJSObject.innerObject);
  }

  serializeToICS() {
    return this.innerObject.toString() + ICAL.newLineChar;
  }
  toString() {
    return this.innerObject.toString();
  }

  addSubcomponent(comp) {
    comp.getReferencedTimezones().forEach(this.addTimezoneReference, this);
    const jscomp = comp.wrappedJSObject.innerObject;
    this.innerObject.addSubcomponent(jscomp);
  }

  propertyIterator = null;
  getFirstProperty(kind) {
    if (kind == "ANY") {
      kind = null;
    } else if (kind) {
      kind = kind.toLowerCase();
    }
    const innerObject = this.innerObject;
    this.propertyIterator = (function* () {
      const props = innerObject.getAllProperties(kind);
      if (!props) {
        return;
      }
      for (const prop of props) {
        const hell = prop.getValues();
        if (hell.length > 1) {
          // Uh oh, multiple property values. Our code expects each as one
          // property. I hate API incompatibility!
          for (const devil of hell) {
            const thisprop = new ICAL.Property(prop.toJSON(), prop.parent);
            thisprop.removeAllValues();
            thisprop.setValue(devil);
            yield new CalIcalProperty(thisprop);
          }
        } else {
          yield new CalIcalProperty(prop);
        }
      }
    })();

    return this.getNextProperty(kind);
  }

  getNextProperty(kind) {
    if (this.propertyIterator) {
      const next = this.propertyIterator.next();
      if (next.done) {
        this.propertyIterator = null;
      }

      return next.value;
    }
    return this.getFirstProperty(kind);
  }

  _getNextParentVCalendar() {
    let vcalendar = this;
    while (vcalendar && vcalendar.componentType != "VCALENDAR") {
      vcalendar = vcalendar.parent;
    }
    return vcalendar || this;
  }

  addProperty(prop) {
    try {
      const datetime = prop.valueAsDatetime;
      if (datetime && datetime.timezone) {
        this._getNextParentVCalendar().addTimezoneReference(datetime.timezone);
      }
    } catch (e) {
      // If there is an issue adding the timezone reference, don't make
      // that break adding the property.
    }

    const jsprop = prop.wrappedJSObject.innerObject;
    this.innerObject.addProperty(jsprop);
  }

  addTimezoneReference(timezone) {
    if (timezone) {
      if (!this.mReferencedZones.has(timezone.tzid) && this.componentType == "VCALENDAR") {
        const comp = timezone.icalComponent;
        if (comp) {
          this.addSubcomponent(comp);
        }
      }

      this.mReferencedZones.set(timezone.tzid, timezone);
    }
  }

  getReferencedTimezones() {
    return [...this.mReferencedZones.values()];
  }

  serializeToICSStream() {
    const data = this.innerObject.toString();
    const stream = Cc["@mozilla.org/io/string-input-stream;1"].createInstance(
      Ci.nsIStringInputStream
    );
    stream.setUTF8Data(data);
    return stream;
  }
}

/** @implements {calIICSService} */
export const CalICSService = new (class {
  QueryInterface = ChromeUtils.generateQI(["calIICSService"]);
  classID = Components.ID("{c61cb903-4408-41b3-bc22-da0b27efdfe1}");

  constructor() {
    this.wrappedJSObject = this;
  }

  parseICS(serialized) {
    const comp = ICAL.parse(serialized);
    return new calIcalComponent(preferOwnTimezones(new ICAL.Component(comp)));
  }

  parseICSAsync(serialized, listener) {
    // XXX: should we cache the worker?
    const worker = new ChromeWorker("resource:///modules/CalICSService.worker.mjs", {
      type: "module",
    });
    worker.onmessage = function (event) {
      const icalComp = new calIcalComponent(preferOwnTimezones(new ICAL.Component(event.data)));
      listener.onParsingComplete(Cr.OK, icalComp);
    };
    worker.onerror = function (event) {
      lazy.log.error(`Parsing failed; ${event.message}. ICS data:\n${serialized}`);
      listener.onParsingComplete(Cr.NS_ERROR_FAILURE, null);
    };
    worker.postMessage(serialized);
  }

  createIcalComponent(kind) {
    return new calIcalComponent(new ICAL.Component(kind.toLowerCase()));
  }

  createIcalProperty(kind) {
    const name = kind.toLowerCase();
    const property = new CalIcalProperty(new ICAL.Property(name));
    if (name == "conference") {
      property.setParameter("VALUE", "URI");
    }
    return property;
  }

  /**
   * Parses one unfolded iCalendar property line.
   *
   * @param {string} str - The property line, with an optional line ending.
   * @param {boolean} [preserveWhitespace=false] - When true, removes only a final
   *   LF or CRLF so spaces at the end of a text value are preserved. Otherwise,
   *   trims whitespace from both ends of the line.
   * @returns {calIIcalProperty} The parsed property.
   * @throws {Error} If the property line cannot be parsed.
   */
  createIcalPropertyFromString(str, preserveWhitespace = false) {
    const line = preserveWhitespace ? str.replace(/\r?\n$/, "") : str.trim();
    return new CalIcalProperty(ICAL.Property.fromString(line, ICAL.design.icalendar));
  }
})();
export { CalICSService as icsService };
