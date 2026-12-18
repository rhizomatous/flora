package agentapi

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

const maxUploadBytes = 100 << 20

type Uploads struct {
	client *s3.Client
	bucket string
	public *url.URL
	slots  chan struct{}
}

var bucketName = regexp.MustCompile("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")

// NewUploads returns nil when uploads are disabled. The host chooses both
// destinations and supplies credentials directly, without ambient AWS profiles.
func NewUploads(getenv func(string) string) (*Uploads, error) {
	endpoint := getenv("FLORA_UPLOAD_S3_ENDPOINT")
	region := getenv("FLORA_UPLOAD_S3_REGION")
	bucket := getenv("FLORA_UPLOAD_S3_BUCKET")
	id := getenv("FLORA_UPLOAD_S3_ACCESS_KEY_ID")
	secret := getenv("FLORA_UPLOAD_S3_SECRET_ACCESS_KEY")
	public := getenv("FLORA_UPLOAD_PUBLIC_URL")
	if endpoint == "" && region == "" && bucket == "" && id == "" && secret == "" && public == "" {
		return nil, nil
	}
	if region == "" || id == "" || secret == "" || !bucketName.MatchString(bucket) {
		return nil, errors.New("set a valid FLORA_UPLOAD_S3_BUCKET, FLORA_UPLOAD_S3_REGION, FLORA_UPLOAD_S3_ACCESS_KEY_ID and FLORA_UPLOAD_S3_SECRET_ACCESS_KEY")
	}
	if _, err := uploadURL(endpoint); err != nil {
		return nil, fmt.Errorf("FLORA_UPLOAD_S3_ENDPOINT: %w", err)
	}
	base, err := uploadURL(public)
	if err != nil {
		return nil, fmt.Errorf("FLORA_UPLOAD_PUBLIC_URL: %w", err)
	}
	client := s3.New(s3.Options{
		Region:                     region,
		BaseEndpoint:               aws.String(strings.TrimRight(endpoint, "/")),
		UsePathStyle:               true,
		Credentials:                credentials.NewStaticCredentialsProvider(id, secret, ""),
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		HTTPClient:                 &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	})
	return &Uploads{client: client, bucket: bucket, public: base, slots: make(chan struct{}, 4)}, nil
}

func uploadURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || strings.ContainsAny(raw, "?#") || (u.Scheme != "https" && !(u.Scheme == "http" && net.ParseIP(u.Hostname()).IsLoopback())) {
		return nil, errors.New("use an HTTPS base URL without credentials, query or fragment (HTTP allowed on loopback)")
	}
	return u, nil
}

var mediaExtensions = map[string]string{
	"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
	"video/mp4": ".mp4", "video/webm": ".webm",
}

// serve accepts raw bytes. Only the server chooses the key and media type.
// A successful response is a single public URL for use in Markdown.
func (u *Uploads) serve(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "Use POST.", http.StatusMethodNotAllowed)
		return
	}
	if u == nil {
		http.Error(w, "Media uploads are disabled. Configure S3 storage on the Flora host.", http.StatusServiceUnavailable)
		return
	}
	if r.ContentLength > maxUploadBytes {
		http.Error(w, "Choose a file up to 100 MiB.", http.StatusRequestEntityTooLarge)
		return
	}
	select {
	case u.slots <- struct{}{}:
		defer func() { <-u.slots }()
	default:
		http.Error(w, "Too many uploads in progress. Try again shortly.", http.StatusTooManyRequests)
		return
	}

	deadline := time.Now().Add(2 * time.Minute)
	ctx, cancel := context.WithDeadline(r.Context(), deadline)
	defer cancel()
	controller := http.NewResponseController(w)
	if controller.SetReadDeadline(deadline) == nil {
		defer controller.SetReadDeadline(time.Time{})
	}
	// A seekable body lets the SDK sign and retry a single PUT. Limit the
	// bytes actually received even for requests without a Content-Length.
	f, err := os.CreateTemp("", "flora-upload-*")
	if err != nil {
		http.Error(w, "Cannot prepare media upload.", http.StatusInternalServerError)
		return
	}
	defer os.Remove(f.Name())
	defer f.Close()
	n, err := io.Copy(f, http.MaxBytesReader(w, r.Body, maxUploadBytes))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			http.Error(w, "Choose a file up to 100 MiB.", http.StatusRequestEntityTooLarge)
		} else {
			http.Error(w, "Could not receive the file.", http.StatusBadRequest)
		}
		return
	}
	var head [512]byte
	count, err := f.ReadAt(head[:], 0)
	if err != nil && !errors.Is(err, io.EOF) {
		http.Error(w, "Cannot read media upload.", http.StatusInternalServerError)
		return
	}
	mime := http.DetectContentType(head[:count])
	ext, ok := mediaExtensions[mime]
	if !ok {
		http.Error(w, "Choose a PNG, JPEG, GIF, WebP, MP4 or WebM file.", http.StatusUnsupportedMediaType)
		return
	}
	key := "flora/" + rand.Text() + ext
	_, err = u.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket: aws.String(u.bucket), Key: aws.String(key), Body: io.NewSectionReader(f, 0, n),
		ContentLength: aws.Int64(n), ContentType: aws.String(mime),
	})
	if err != nil {
		// Provider errors can include the signed request or private endpoint.
		http.Error(w, "Storage rejected the upload. Check the Flora host's S3 configuration and write permissions.", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprintln(w, u.public.JoinPath(key).String())
}
