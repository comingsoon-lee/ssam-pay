// 데이터 저장 및 비즈니스 로직 관리 모듈 (Firebase 연동)

import { firebaseConfig } from './config.js';

if (firebase.apps.length === 0) {
  firebase.initializeApp(firebaseConfig);
}
const db = firebase.firestore();
const auth = firebase.auth();
const provider = new firebase.auth.GoogleAuthProvider();

const DEFAULT_SETTINGS = {
  teacherName: '김OO 선생님',
  hourlyRate: 13000,
  hourlyRateHistory: [],
  defaultMorningStart: '07:00',
  defaultMorningEnd: '09:00',
  defaultAfternoonStart: '17:30',
  defaultAfternoonEnd: '19:30',
  paydayType: 'last_workday',
  bankName: '신한은행',
  accountNumber: '',
  publicDataApiKey: '',
  theme: 'dark'
};

export const store = {
  data: {
    settings: { ...DEFAULT_SETTINGS },
    records: {}
  },
  
  // Auth logic
  login() {
    return auth.signInWithPopup(provider).catch(err => {
      if (!err) return;
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        return;
      }
      if (
        err.code === 'auth/popup-blocked' ||
        err.code === 'auth/operation-not-supported-in-this-environment'
      ) {
        return auth.signInWithRedirect(provider);
      }
      alert(err.message);
    });
  },
  
  logout() {
    return auth.signOut();
  },
  
  onAuthStateChanged(callback) {
    if (typeof auth.getRedirectResult === 'function') {
      auth.getRedirectResult().catch(err => {
        console.error('Redirect auth error:', err);
        if (err && err.message) {
          alert(err.message);
        }
      });
    }

    auth.onAuthStateChanged(user => {
      if (user) {
        this.startSync(() => {
          callback(user);
        });
      } else {
        this.stopSync();
        callback(null);
      }
    });
  },

  unsubSettings: null,
  unsubRecords: null,

  startSync(onReady) {
    this.stopSync();
    let settingsLoaded = false;
    let recordsLoaded = false;
    
    const checkReady = () => {
      if (settingsLoaded && recordsLoaded && onReady) {
        onReady();
        onReady = null; 
      }
      if (settingsLoaded && recordsLoaded) {
        window.dispatchEvent(new Event('storeUpdated'));
      }
    };

    this.unsubSettings = db.collection('appData').doc('settings').onSnapshot(doc => {
      if (doc.exists) {
        this.data.settings = { ...DEFAULT_SETTINGS, ...doc.data() };
        // auto heal hourlyRate
        const rate = Number(this.data.settings.hourlyRate);
        if (isNaN(rate) || rate <= 0) {
          this.data.settings.hourlyRate = DEFAULT_SETTINGS.hourlyRate;
        }
        this.data.settings.hourlyRateHistory = this.normalizeHourlyRateHistory(this.data.settings.hourlyRateHistory);
      } else {
        this.data.settings = { ...DEFAULT_SETTINGS, hourlyRateHistory: [] };
      }
      settingsLoaded = true;
      checkReady();
    }, err => {
      console.error("Settings sync error", err);
      if (err.code === 'permission-denied') {
        alert("데이터베이스 접근 권한이 없습니다. 파이어베이스 콘솔에서 '보안 규칙(Rules)'을 설정해주세요.");
      }
      settingsLoaded = true;
      checkReady();
    });

    this.unsubRecords = db.collection('records').onSnapshot(snapshot => {
      this.data.records = {};
      snapshot.forEach(doc => {
        this.data.records[doc.id] = doc.data();
      });
      recordsLoaded = true;
      checkReady();
    }, err => {
      console.error("Records sync error", err);
      if (err.code === 'permission-denied') {
        alert("데이터베이스 접근 권한이 없습니다. 관리자에게 문의하세요.");
        this.logout();
      }
      recordsLoaded = true;
      checkReady();
    });
  },

  stopSync() {
    if (this.unsubSettings) {
      this.unsubSettings();
      this.unsubSettings = null;
    }
    if (this.unsubRecords) {
      this.unsubRecords();
      this.unsubRecords = null;
    }
    this.data.records = {};
  },

  getSettings() {
    return this.data.settings;
  },

  saveSettings(settings) {
    const prevSettings = this.data.settings;
    const updated = { ...prevSettings, ...settings };
    updated.hourlyRateHistory = this.normalizeHourlyRateHistory(updated.hourlyRateHistory);
    this.data.settings = updated;
    return Promise.resolve(db.collection('appData').doc('settings').set(updated, { merge: true }))
      .then(() => updated)
      .catch(err => {
        this.data.settings = prevSettings;
        throw err;
      });
  },

  normalizeHourlyRateHistory(history) {
    if (!Array.isArray(history)) return [];
    const map = new Map();
    history.forEach(item => {
      if (!item || typeof item.effectiveDate !== 'string') return;
      const effectiveDate = item.effectiveDate.trim();
      const rate = Number(item.rate);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) || isNaN(rate) || rate <= 0) return;
      map.set(effectiveDate, rate);
    });
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([effectiveDate, rate]) => ({ effectiveDate, rate }));
  },

  getHourlyRateForDate(dateStr, settings) {
    const activeSettings = settings || this.getSettings();
    const baseRate = Number(activeSettings.hourlyRate) || DEFAULT_SETTINGS.hourlyRate;
    const history = this.normalizeHourlyRateHistory(activeSettings.hourlyRateHistory);

    if (dateStr && history.length > 0) {
      let matchedRate = null;
      for (const entry of history) {
        if (entry.effectiveDate <= dateStr) {
          matchedRate = entry.rate;
        } else {
          break;
        }
      }
      if (matchedRate !== null) {
        return matchedRate;
      }
    }

    return baseRate;
  },

  getAllRecords() {
    return this.data.records;
  },

  getRecordsForMonth(year, month) {
    const records = this.getAllRecords();
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const result = {};
    for (const [dateStr, record] of Object.entries(records)) {
      if (dateStr.startsWith(prefix)) {
        result[dateStr] = record;
      }
    }
    return result;
  },

  getRecord(dateStr) {
    return this.getAllRecords()[dateStr] || null;
  },

  saveRecord(dateStr, recordData) {
    return Promise.resolve(db.collection('records').doc(dateStr).set(recordData));
  },

  deleteRecord(dateStr) {
    return Promise.resolve(db.collection('records').doc(dateStr).delete());
  },

  isHoliday(dateStr) {
    const record = this.getRecord(dateStr);
    return record && record.isHoliday ? true : false;
  },

  getHolidayName(dateStr) {
    const record = this.getRecord(dateStr);
    return record && record.holidayName ? record.holidayName : '';
  },

  isValidTimeRange(startTimeStr, endTimeStr) {
    if (!startTimeStr || !endTimeStr) return false;
    const [startH, startM] = startTimeStr.split(':').map(Number);
    const [endH, endM] = endTimeStr.split(':').map(Number);
    if ([startH, startM, endH, endM].some(v => isNaN(v))) return false;
    return (endH * 60 + endM) > (startH * 60 + startM);
  },

  calculateHours(startTimeStr, endTimeStr) {
    if (!startTimeStr || !endTimeStr) return 0;
    
    const [startH, startM] = startTimeStr.split(':').map(Number);
    const [endH, endM] = endTimeStr.split(':').map(Number);
    if ([startH, startM, endH, endM].some(v => isNaN(v))) return 0;
    
    const totalMins = (endH * 60 + endM) - (startH * 60 + startM);
    if (totalMins <= 0) return 0;
    
    // 분 단위를 10진수 시간 단위로 변환 (예: 30분 -> 0.5시간)
    return Math.round((totalMins / 60) * 100) / 100;
  },

  calculateDailyWage(record, hourlyRate, settings, dateStr = null) {
    const activeSettings = settings || this.getSettings();
    const recordRate = record && Number(record.appliedHourlyRate) > 0 ? Number(record.appliedHourlyRate) : 0;
    const dateRate = dateStr ? this.getHourlyRateForDate(dateStr, activeSettings) : 0;
    const fallbackRate = Number(hourlyRate) > 0 ? Number(hourlyRate) : (Number(activeSettings.hourlyRate) || DEFAULT_SETTINGS.hourlyRate);
    const rate = recordRate || dateRate || fallbackRate;

    if (!record || !record.morning || !record.afternoon) {
      return { totalHours: 0, wage: 0, appliedRate: rate, morningHours: 0, afternoonHours: 0 };
    }
    
    let morningHours = 0;
    let afternoonHours = 0;

    if (record.morning.status === 'worked') {
      const startTime = record.morning.startTime || activeSettings.defaultMorningStart || '07:00';
      const endTime = record.morning.endTime || activeSettings.defaultMorningEnd || '09:00';
      morningHours = this.calculateHours(startTime, endTime);
    }

    if (record.afternoon.status === 'worked') {
      const startTime = record.afternoon.startTime || activeSettings.defaultAfternoonStart || '17:30';
      const endTime = record.afternoon.endTime || activeSettings.defaultAfternoonEnd || '19:30';
      afternoonHours = this.calculateHours(startTime, endTime);
    }

    const totalHours = morningHours + afternoonHours;
    const wage = Math.round(totalHours * rate);

    return {
      totalHours,
      wage,
      appliedRate: rate,
      morningHours,
      afternoonHours
    };
  },

  exportData() {
    const data = {
      settings: this.getSettings(),
      records: this.getAllRecords()
    };
    return JSON.stringify(data, null, 2);
  },

  parseBackupData(jsonString) {
    const data = JSON.parse(jsonString);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('올바른 백업 JSON 형식이 아닙니다.');
    }

    const hasSettings = data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings);
    const hasRecords = data.records && typeof data.records === 'object' && !Array.isArray(data.records);
    if (!hasSettings && !hasRecords) {
      throw new Error('복원할 설정 또는 근무 기록 데이터가 없습니다.');
    }

    const validRecords = {};
    if (hasRecords) {
      for (const [dateStr, record] of Object.entries(data.records)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && record && typeof record === 'object' && !Array.isArray(record)) {
          validRecords[dateStr] = record;
        }
      }
    }

    return {
      settings: hasSettings ? data.settings : null,
      records: validRecords
    };
  },

  async importData(dataOrJsonString) {
    const parsed = typeof dataOrJsonString === 'string'
      ? this.parseBackupData(dataOrJsonString)
      : dataOrJsonString;

    const tasks = [];
    if (parsed.settings) {
      tasks.push(this.saveSettings(parsed.settings));
    }
    if (parsed.records) {
      for (const [dateStr, record] of Object.entries(parsed.records)) {
        tasks.push(this.saveRecord(dateStr, record));
      }
    }

    await Promise.all(tasks);
    return true;
  }
};
