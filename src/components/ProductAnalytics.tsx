import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  captureAttribution,
  retryQueuedAnalyticsEvents,
  trackPageView,
} from '@/lib/productAnalytics';
import { loadMetaPixel } from '@/lib/metaPixel';

const ProductAnalytics = () => {
  const location = useLocation();

  useEffect(() => {
    captureAttribution();
    loadMetaPixel();
  }, []);

  useEffect(() => {
    void trackPageView(location.pathname);
  }, [location.pathname]);

  useEffect(() => {
    const retry = () => void retryQueuedAnalyticsEvents();

    retry();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, []);

  return null;
};

export default ProductAnalytics;
